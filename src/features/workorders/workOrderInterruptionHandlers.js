import { getJobInterruptions, isStoppedInterruptionLog, resolveWorkOrderStartValue, resolveClampedInterruptionInterval } from './workOrderInterruptions.js'
import { readLiveSourceJobResult, createWorkOrderConflictError, isMissingWorkOrderRowError, handleDeletedWorkOrderWriteError } from './workOrderLiveSource.js'
import { parseJobTechnicians, parseInterruptionTargetFromTitle, resolvePendingRepairTarget } from './workOrderPendingMachines.js'
import { parseAssignedTechList, resolveAutoWaitingStatus } from './workOrderNormalize.js'
import { resolveTechnicianAvailabilityWarning } from './workOrderTechAvailability.js'
import { isPrivilegedStaff } from './workOrderPermissions.js'
import { resolveLinkedRepairRequestId } from './workOrderSubmitHandlers.js'
import { notifyLineInterruptionAssigned } from '../../utils/line.js'
import {
  approveRepairRequest,
  updateRepairRequest,
  syncWorkOrderToRepairRequest,
  syncRepairWorkOrderRecord,
  normalizeRepairRecord,
  encodeRepairProblemDescription,
  buildRepairProblemDescriptionMeta,
  appendStatusHistoryEntry,
  createClientEntryId,
  parseStatusHistory,
  isFinishedStatusValue,
  isOpenRepairStatus,
  canonicalizeTimelineStatus,
} from '../../modules/repair'
import {
  claimWorkOrderTechLocks,
  commitWorkOrderTechLocks,
  mergeLockHolderWithRecord,
  reclaimSourceTechLocks,
  releaseWorkOrderTechLocks,
  resolveWorkOrderLockHolder,
} from './workOrderTechLock.js'

// Stateful interruption handlers moved verbatim out of the WorkOrders
// component to meet the complexity gate. Every free variable of the
// original closure is an explicit deps field; bodies are unchanged and
// run at call time exactly as before (same state snapshot semantics).

export function deductTechnicians(currentTechs = [], pulledTechs = []) {
  const current = parseAssignedTechList(currentTechs)
  const pulled = new Set(parseAssignedTechList(pulledTechs))
  return current.filter((t) => !pulled.has(t))
}

export function restoreTechnicians(currentTechs = [], returnedTechs = []) {
  const current = parseAssignedTechList(currentTechs)
  const returned = parseAssignedTechList(returnedTechs)
  return Array.from(new Set([...current, ...returned]))
}

export function shouldWarnLinkedRepairSyncFailure(event) {
  return Boolean(event?.woSyncAction === 'failed' && !event?.woSyncWarningHandled)
}

async function syncRepairTargetWorkOrderRecord(record, label) {
  try {
    return await syncRepairWorkOrderRecord(record, { createIfMissing: false })
  } catch (syncErr) {
    console.warn(label, syncErr)
    return { action: 'failed', error: syncErr }
  }
}

export function resolveInterruptionStartContext({
  targetTask = null,
  name = '',
  explicitJobType = null,
  interruptionLogId = null,
  interruptionTargetInfo = null,
  allJobs = [],
} = {}) {
  let targetJob = null
  if (targetTask) {
    if (targetTask.source === 'REPAIR_REQUEST') {
      targetJob = targetTask
    } else if (Array.isArray(allJobs)) {
      targetJob = allJobs.find(
        (j) =>
          (j.id && j.id === targetTask.refId) ||
          (j.Job_ID && j.Job_ID === targetTask.refId) ||
          (j.WO_ID && j.WO_ID === targetTask.refId)
      ) || targetTask.raw || null
    }
  }

  let derivedTargetInfo = null
  if (targetTask) {
    const isRepairTarget = targetTask.source === 'REPAIR_REQUEST'
    const parsedFromName = parseInterruptionTargetFromTitle(name)
    derivedTargetInfo = {
      reqId: isRepairTarget
        ? (targetTask.reqId || targetTask.raw?.id || targetTask.refId || null)
        : (parsedFromName.reqNo || null),
      serial: isRepairTarget ? (targetTask.cylinder_serial || targetTask.raw?.cylinder_serial || null) : null,
      mc: targetTask.mc || null,
      targetJobId: targetTask.source === 'WORK_ORDER' ? (targetTask.refId || targetTask.woId || null) : null,
      targetJobType: explicitJobType || targetTask.jobType || null,
      ...(interruptionLogId ? { interruptionLogId } : {}),
    }
  } else if (interruptionLogId) {
    const parsed = parseInterruptionTargetFromTitle(name)
    derivedTargetInfo = {
      reqId: parsed.reqNo || null,
      mc: parsed.mc || null,
      targetJobType: explicitJobType || null,
      interruptionLogId,
    }
  } else if (interruptionTargetInfo) {
    derivedTargetInfo = { ...interruptionTargetInfo }
    if (explicitJobType && !derivedTargetInfo.targetJobType) {
      derivedTargetInfo.targetJobType = explicitJobType
    }
  } else if (name) {
    const parsed = parseInterruptionTargetFromTitle(name)
    if (parsed.reqNo || parsed.mc || explicitJobType) {
      derivedTargetInfo = {
        reqId: parsed.reqNo,
        mc: parsed.mc,
        targetJobType: explicitJobType || null,
      }
    }
  }

  return { targetJob, derivedTargetInfo }
}

// Was `const handleStartInterruption = async (taskName) => {...}`.
const inFlightInterruptionOps = new Set()

function getInterruptionLockKey(job) {
  return String(job?.id || job?.Job_ID || job?.['Job ID'] || job?.WO_ID || 'unknown')
}

function parseInterruptionPulledTechs(log) {
  return parseAssignedTechList(log?.pulled_techs || log?.technicians || [])
}

function isReturnedToPoolLog(log) {
  const value = log?.returned_to_pool
  if (value === true || value === 1) return true
  return typeof value === 'string' && value.trim().toLowerCase() === 'true'
}

function resolveInterruptionLogLockHolder(log, sourceJob = null) {
  const logId = String(log?.id ?? log?.interruptionLogId ?? '').trim()
  const sourceHolder = resolveWorkOrderLockHolder(sourceJob, 'WORK_ORDER')
  const sourceKey = String(
    sourceHolder?.holderId ||
    sourceJob?.id ||
    sourceJob?.Job_ID ||
    sourceJob?.['Job ID'] ||
    sourceJob?.WO_ID ||
    ''
  ).trim()
  if (logId) {
    const holder = resolveWorkOrderLockHolder(logId, 'INTERRUPTION')
    return holder?.holderId ? { ...holder, holderLabel: holder.holderLabel || logId } : null
  }
  const logKey = String(
    log?.start_time || log?.created_at || log?.timestamp || log?.task_name || 'log'
  ).trim()
  const holderId = sourceKey ? `${sourceKey}:${logKey}` : logKey
  if (!holderId) return null
  const holder = resolveWorkOrderLockHolder(holderId, 'INTERRUPTION')
  return holder?.holderId ? { ...holder, holderLabel: holder.holderLabel || holderId } : null
}

function resolveTargetWorkOrderLockHolder({ liveTargetJob = null, targetJob = null, targetJobId = null, targetInfo = null } = {}) {
  const candidates = [liveTargetJob, targetJob, targetJobId || targetInfo?.targetJobId]
  for (const candidate of candidates) {
    if (!candidate) continue
    const holder = resolveWorkOrderLockHolder(candidate, 'WORK_ORDER')
    if (!holder?.holderId) continue
    return { ...holder, holderLabel: holder.holderLabel || holder.holderId }
  }
  return null
}

function resolveTargetRepairLockHolder({
  matchedReq = null,
  snapshotReq = null,
  repairTargetSource = null,
  targetJob = null,
  targetReqId = null,
  targetInfo = null,
} = {}) {
  let unwrappedTarget = null
  if (targetJob) {
    unwrappedTarget = resolvePendingRepairTarget(targetJob) || targetJob
  }
  const candidates = [matchedReq, repairTargetSource, snapshotReq, unwrappedTarget]
  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== 'object') continue
    const holder = resolveWorkOrderLockHolder(candidate, 'REPAIR')
    if (!holder?.holderId) continue
    return { ...holder, holderLabel: holder.holderLabel || holder.holderId }
  }
  const fallbackId = String(
    targetInfo?.reqId || targetReqId || targetJob?.reqId || targetJob?.id || targetJob?.request_no || ''
  ).trim()
  if (!fallbackId) return null
  const holder = resolveWorkOrderLockHolder(fallbackId, 'REPAIR')
  return holder?.holderId ? { ...holder, holderLabel: holder.holderLabel || fallbackId } : null
}

function resolveTargetLockHolderForStart({
  isWorkOrderTarget,
  liveTargetJob,
  targetJob,
  targetJobId,
  targetReqId,
  targetInfo,
  matchedReq,
  snapshotReq,
  repairTargetSource,
}) {
  if (isWorkOrderTarget || targetJobId || targetInfo?.targetJobId) {
    const woHolder = resolveTargetWorkOrderLockHolder({
      liveTargetJob,
      targetJob,
      targetJobId: targetJobId || targetInfo?.targetJobId,
      targetInfo,
    })
    if (woHolder) return woHolder
  }
  if (targetReqId || targetInfo?.reqId || targetJob?.source === 'REPAIR_REQUEST') {
    const repairHolder = resolveTargetRepairLockHolder({
      matchedReq,
      snapshotReq,
      repairTargetSource,
      targetJob: isWorkOrderTarget ? null : targetJob,
      targetReqId,
      targetInfo,
    })
    if (repairHolder) return repairHolder
  }
  return null
}

function resolveReleasedTargetLockHolder({ holderType, record, fallbackId }) {
  if (holderType === 'WORK_ORDER') {
    return resolveTargetWorkOrderLockHolder({
      liveTargetJob: record,
      targetJobId: fallbackId,
    })
  }
  return resolveTargetRepairLockHolder({
    matchedReq: record,
    targetReqId: fallbackId,
  })
}

// Re-read the target Work Order right before merging pulled technicians so
// concurrent target assignments/status changes are not overwritten by the
// stale render snapshot. Falls back to the snapshot only when the live read
// is unavailable or fails.
async function readLiveTargetJob({ targetJob, workOrderApi }) {
  if (!targetJob) return targetJob
  const liveId =
    targetJob?.id ||
    targetJob?._id ||
    targetJob?.Job_ID ||
    targetJob?.['Job ID'] ||
    targetJob?.WO_ID ||
    targetJob?.wo_id
  if (!liveId || typeof workOrderApi?.get !== 'function') return targetJob
  try {
    const live = await workOrderApi.get(liveId)
    // Once get() exists, a null result means the target row is gone; falling
    // back to the stale snapshot would resurrect it on save.
    return live || null
  } catch (err) {
    // A deleted target is not a transient failure: there is nothing to update,
    // and falling back to the snapshot would try to resurrect a missing row.
    if (isMissingWorkOrderRowError(err)) return null
    console.warn('[interruption] Live target read failed; falling back to snapshot:', err)
    return targetJob
  }
}

// BUG-060: a live read that proves the repair row is gone returns a sentinel
// instead of falling back to a stale snapshot; release then classifies it
// `targetMissing` so the source technicians can be restored.
const MISSING_LIVE_REPAIR_REQUEST = Object.freeze({ __missingLiveRepairRequest: true })

// Re-read a repair request right before an interruption writes its status or
// technicians. A stale snapshot must not reopen a request another supervisor
// already completed/cancelled.
async function readLiveRepairRequest({ repairRequest, repairRequestApi }) {
  if (!repairRequest) return null
  const normalized = resolvePendingRepairTarget(repairRequest) || repairRequest
  const id = normalized.id ?? normalized._id ?? normalized.request_no
  if (!id || !repairRequestApi) return normalized
  try {
    if (typeof repairRequestApi.getById === 'function') {
      const row = await repairRequestApi.getById(id)
      return row || MISSING_LIVE_REPAIR_REQUEST
    }
    if (typeof repairRequestApi.get === 'function') {
      const row = await repairRequestApi.get(id)
      return row || MISSING_LIVE_REPAIR_REQUEST
    }
    if (typeof repairRequestApi.list === 'function') {
      const rows = await repairRequestApi.list()
      if (!Array.isArray(rows)) return normalized
      return rows.find(
        (r) => r && (String(r.id ?? '') === String(id) || String(r.request_no ?? '') === String(id))
      ) || MISSING_LIVE_REPAIR_REQUEST
    }
  } catch (err) {
    if (isMissingWorkOrderRowError(err)) return MISSING_LIVE_REPAIR_REQUEST
    console.warn('[interruption] Live repair-request read failed; falling back to snapshot:', err)
  }
  return normalized
}

export async function startInterruption({
  interruptionJob,
  canEdit = true,
  taskName,
  interruptionTaskName,
  selectedTechs = [],
  noTechRemaining = false,
  targetJob = null,
  targetInfo = null,
  saveJob,
  setInterruptionJob,
  setInterruptionTaskName,
  toast,
  user,
  technicians = [],
  systemUsers = [],
  repairRequests = [],
  repairsLoaded = null,
  repairsError = null,
  repairRequestApi = null,
  onRepairChanged = null,
  workOrderApi = null,
  techAvailabilityMap = null,
  availability = null,
  availabilityMap = null,
}) {
  if (!interruptionJob || !canEdit) return
  if (isFinishedStatusValue(interruptionJob.Status || interruptionJob.status)) {
    return toast.warning('ไม่สามารถเริ่มงานแทรกได้', 'ใบสั่งงานนี้จบงานหรือถูกยกเลิกแล้ว')
  }
  const lockKey = getInterruptionLockKey(interruptionJob)
  if (inFlightInterruptionOps.has(lockKey)) return
  const name = (taskName || interruptionTaskName || '').trim()
  if (!name) return toast.warning('กรุณาระบุชื่องานแทรก', 'เช่น ไปขึ้นด้าย เครื่อง 12334')
  const techList = parseAssignedTechList(selectedTechs)
  // BUG-040: the fallback selector must not let a busy technician be pulled to
  // a target. Check the availability map passed by the page (built with the
  // source job excluded, and ignore source identifiers defensively here too).
  const effectiveAvailability = techAvailabilityMap || availabilityMap || availability || {}
  if (techList.length > 0) {
    const busyWarning = resolveTechnicianAvailabilityWarning({
      techNames: techList,
      availability: effectiveAvailability,
      repairsLoaded,
      repairsError,
      ignoreBusyJobIds: [
        lockKey,
        interruptionJob.id,
        interruptionJob.Job_ID,
        interruptionJob['Job ID'],
        interruptionJob.WO_ID,
        interruptionJob.wo_id,
        resolveLinkedRepairRequestId(interruptionJob, repairRequests),
      ],
    })
    if (busyWarning) {
      return toast.warning(busyWarning.title, busyWarning.message)
    }
  }
  inFlightInterruptionOps.add(lockKey)

  let sourceJob = interruptionJob
  let sourceSaved = false
  let targetSaved = false
  let targetBaseline = null
  let pendingUpdatedTargetJob = null
  let savedSource = null
  let savedTarget = null
  let targetLockHolder = null
  let targetLockTechs = []
  let targetLockLeaseId = null
  let sourceLockHolder = null
  let sourceReleaseAttempted = false
  let sourceLinkedToRepair = false
  let sourceRepairSynced = false
  let updatedTargetRepairRecord = null
  let targetRepairBaseline = null
  let targetRepairWriteId = null
  let targetRepairModified = false
  let linkedWoRepairSyncFailed = false
  const emitTargetRepairSyncChanged = (record, woSyncRes) => {
    if (!record || typeof onRepairChanged !== 'function') return
    onRepairChanged({
      type: 'update',
      record,
      woSyncAction: woSyncRes?.action || 'none',
      ...(woSyncRes?.action === 'failed' ? { woSyncWarningHandled: true } : {}),
      ...(woSyncRes?.error ? { error: woSyncRes.error } : {}),
    })
  }
  try {
    // `liveVersion` is undefined unless a live row was actually read, so a
    // missing API or failed read keeps today's absolute-save behavior.
    const liveRead = await readLiveSourceJobResult({ job: interruptionJob, workOrderApi })
    // The row was deleted by another device: a snapshot save would recreate it.
    if (liveRead.missing) {
      toast.warning('ใบสั่งงานถูกลบไปแล้ว', 'รายการนี้ถูกลบโดยผู้ใช้อื่น จึงไม่สามารถบันทึกได้ กรุณารีเฟรชข้อมูล')
      setInterruptionJob(null)
      return
    }
    sourceJob = liveRead.job
    const sourceVersion = liveRead.liveVersion
    if (isFinishedStatusValue(sourceJob.Status || sourceJob.status)) {
      return toast.warning('ไม่สามารถเริ่มงานแทรกได้', 'ใบสั่งงานนี้จบงานหรือถูกยกเลิกแล้ว')
    }

    const currentLogs = getJobInterruptions(sourceJob)

    const originalTechs = parseJobTechnicians(sourceJob)
    const remainingTechs = deductTechnicians(originalTechs, techList)
    const effectiveNoTech = remainingTechs.length === 0 || Boolean(noTechRemaining)
    const startNotice = `${name}${techList.length > 0 ? ` [ย้ายช่าง: ${techList.join(', ')}]` : ''}${effectiveNoTech ? ' (ไม่มีช่างอยู่ - หยุดเวลาชั่วคราว)' : ''}`
    const warnLinkedRepairSyncFailed = () => toast.warning(
      'เริ่มจับเวลางานแทรกแล้ว แต่ซิงค์ใบสั่งงานที่เชื่อมโยงไม่สำเร็จ',
      startNotice
    )

    const newEntry = {
      id: targetInfo?.interruptionLogId || createClientEntryId('INT'),
      task_name: name,
      technicians: techList,
      pulled_techs: techList,
      original_technicians: originalTechs,
      remaining_technicians: remainingTechs,
      no_tech_remaining: effectiveNoTech,
      start_time: new Date().toISOString(),
      end_time: null,
      is_active: true,
      status: techList.length > 0 ? 'PENDING_ACCEPT' : 'ACCEPTED',
      accepted_at: techList.length > 0 ? null : new Date().toISOString(),
      accepted_by: techList.length > 0 ? null : (user?.full_name || user?.username || 'ช่างประจำกะ'),
      accepted_techs: [],
      created_by: user?.full_name || user?.username || 'ช่างประจำกะ',
      target_req_id:
        targetInfo?.reqId ||
        (targetJob?.source === 'REPAIR_REQUEST' ? targetJob?.reqId || targetJob?.id : null) ||
        parseInterruptionTargetFromTitle(name).reqNo ||
        null,
      target_serial: targetInfo?.serial || targetJob?.cylinder_serial || null,
      target_mc:
        targetInfo?.mc ||
        targetJob?.mc ||
        targetJob?.MC ||
        parseInterruptionTargetFromTitle(name).mc ||
        null,
      target_job_id:
        targetInfo?.targetJobId ||
        targetJob?.Job_ID ||
        targetJob?.WO_ID ||
        (targetJob?.source === 'WORK_ORDER' ? targetJob?.refId : null) ||
        null,
      target_job_type: (() => {
        const rawType = targetInfo?.targetJobType || targetInfo?.jobType || targetJob?.JobType || targetJob?.jobType || null
        return rawType ? String(rawType).trim().toUpperCase() : null
      })(),
    }

    const nowIso = new Date().toISOString()
    const updatedLogs = [...currentLogs, newEntry]
    const nextSourceStatus = resolveAutoWaitingStatus({
      currentStatus: sourceJob.Status || sourceJob.status || 'IN_PROGRESS',
      technicians: remainingTechs,
    })
    const sourceHistory = appendStatusHistoryEntry(parseStatusHistory(sourceJob), nextSourceStatus, {
      nowIso,
      techNames: remainingTechs,
    })
    const updatedJob = {
      ...sourceJob,
      Status: nextSourceStatus,
      StatusHistory: sourceHistory,
      Technicians: remainingTechs.join(', '),
      ...(sourceJob.Tech !== undefined ? { Tech: remainingTechs.join(', ') } : {}),
      Interruption_Logs: updatedLogs,
    }

    // CAS the source write against the version just read: a concurrent edit
    // lands first and this start aborts instead of silently overwriting it.
    try {
      savedSource = await saveJob(updatedJob, { expectedUpdatedAt: sourceVersion })
    } catch (err) {
      if (err?.code === 'RECORD_CONFLICT') throw createWorkOrderConflictError()
      throw err
    }
    sourceSaved = true
    setInterruptionJob(updatedJob)

    // If a target job (Work Order) from pending machines was selected, transfer pulled techs to it
    const isWorkOrderTarget = Boolean(
      targetJob &&
      (targetJob.Job_ID !== undefined || targetJob['Job ID'] !== undefined || targetJob.WO_ID !== undefined || targetJob.wo_id !== undefined || targetJob.Status !== undefined)
    )

    // BUG-081 v2 step 2: source committed locks for the pulled techs are
    // released after the source row save, before the target claims them.
    sourceLockHolder = resolveWorkOrderLockHolder(sourceJob, 'WORK_ORDER')
    if (techList.length > 0 && sourceLockHolder?.holderId) {
      sourceReleaseAttempted = true
      await releaseWorkOrderTechLocks({ holder: sourceLockHolder, techs: techList })
    }

    // BUG-081 v2 step 3: if the source is linked to a repair request, await
    // its reverse sync before the target claim so the server live scan no
    // longer sees the linked RR as an active holder of the pulled techs.
    sourceLinkedToRepair = Boolean(resolveLinkedRepairRequestId(updatedJob, repairRequests))
    if (sourceLinkedToRepair) {
      let sourceSyncResult
      try {
        sourceSyncResult = await syncWorkOrderToRepairRequest(updatedJob, {
          repairRequests,
          repairsLoaded,
          repairRequestApi,
          onRepairChanged,
        })
      } catch (syncErr) {
        if (syncErr instanceof Error) throw syncErr
        throw new Error(String(syncErr || 'source repair sync failed'), { cause: syncErr })
      }
      if (sourceSyncResult?.action === 'failed' || sourceSyncResult?.error) {
        const syncError =
          sourceSyncResult?.error instanceof Error
            ? sourceSyncResult.error
            : new Error(sourceSyncResult?.error?.message || 'source repair sync failed')
        throw syncError
      }
      if (sourceSyncResult?.record) {
        const remainingReqTechs = parseAssignedTechList(sourceSyncResult.record.technician_name || '')
        const pulledKeys = new Set(techList.map((t) => String(t).trim().toLowerCase()))
        if (remainingReqTechs.some((t) => pulledKeys.has(String(t).trim().toLowerCase()))) {
          throw new Error('source linked repair still holds pulled technicians')
        }
      }
      sourceRepairSynced = true
    }

    // Resolve the target rows before claiming so the holder uses the
    // canonical persisted row id when available.
    let liveTargetJob = null
    if (isWorkOrderTarget && techList.length > 0) {
      liveTargetJob = await readLiveTargetJob({ targetJob, workOrderApi })
    }
    // Auto-approve or auto-assign target repair context resolved up front so
    // the lease holder id is canonical before the target write.
    const targetReqId = newEntry.target_req_id
    let repairTargetContext = null
    if (targetReqId) {
      const targetReqKey = String(targetReqId).trim().toUpperCase()
      const snapshotReq = (Array.isArray(repairRequests) ? repairRequests : []).find(
        (r) =>
          r &&
          (String(r.id ?? '').trim().toUpperCase() === targetReqKey ||
            String(r.request_no || '').trim().toUpperCase() === targetReqKey)
      )
      const repairTargetSource =
        targetJob?.source === 'REPAIR_REQUEST' ? resolvePendingRepairTarget(targetJob) : null
      const liveReadReq = await readLiveRepairRequest({
        repairRequest: snapshotReq || repairTargetSource,
        repairRequestApi,
      })
      const liveReqMissing = liveReadReq === MISSING_LIVE_REPAIR_REQUEST
      const matchedReq = liveReqMissing ? null : (liveReadReq || snapshotReq || repairTargetSource)
      const currentReqStatus = matchedReq
        ? String(matchedReq.status || 'PENDING').trim().toUpperCase()
        : (liveReqMissing
            ? ''
            : (targetJob?.source === 'REPAIR_REQUEST' ? String(targetJob?.status || 'PENDING').trim().toUpperCase() : ''))
      // CAS the technician merge against the version of the row we just read.
      // Legacy rows without `updated_at` (and fixtures/older deployments) keep
      // the two-option absolute write, exactly as before.
      const repairWriteOptions = matchedReq?.updated_at
        ? { skipNotification: true, expectedUpdatedAt: matchedReq.updated_at }
        : { skipNotification: true }
      const isOpenReq = isOpenRepairStatus(currentReqStatus)
      const canAutoAssign = !user?.role || isPrivilegedStaff(user)
      repairTargetContext = {
        snapshotReq,
        repairTargetSource,
        liveReadReq,
        liveReqMissing,
        matchedReq,
        currentReqStatus,
        repairWriteOptions,
        isOpenReq,
        canAutoAssign,
      }
      targetRepairBaseline = matchedReq || repairTargetSource || snapshotReq || null
      targetRepairWriteId = matchedReq?.id || matchedReq?._id || targetReqId
    }

    targetLockHolder = resolveTargetLockHolderForStart({
      isWorkOrderTarget,
      liveTargetJob,
      targetJob,
      targetJobId: newEntry.target_job_id,
      targetReqId,
      targetInfo,
      matchedReq: repairTargetContext?.matchedReq || null,
      snapshotReq: repairTargetContext?.snapshotReq || null,
      repairTargetSource: repairTargetContext?.repairTargetSource || null,
    })
    if (!targetLockHolder && techList.length > 0) {
      targetLockHolder = resolveInterruptionLogLockHolder(newEntry, sourceJob)
    }
    const targetWillReceiveTechs =
      targetLockHolder?.holderType === 'INTERRUPTION' ||
      (isWorkOrderTarget && Boolean(liveTargetJob) && !isFinishedStatusValue(liveTargetJob?.Status || liveTargetJob?.status)) ||
      (Boolean(targetReqId) && Boolean(repairTargetContext?.isOpenReq) && Boolean(repairTargetContext?.canAutoAssign))
    if (targetLockHolder?.holderId && techList.length > 0 && targetWillReceiveTechs) {
      let rekeyedHolder = targetLockHolder
      const rekeyRecord =
        targetLockHolder.holderType === 'WORK_ORDER'
          ? (liveTargetJob || (isWorkOrderTarget ? targetJob : null))
          : (repairTargetContext?.matchedReq || repairTargetContext?.repairTargetSource || null)
      if (rekeyRecord) {
        rekeyedHolder = mergeLockHolderWithRecord(targetLockHolder, rekeyRecord, targetLockHolder.holderType)
      }
      targetLockHolder = rekeyedHolder
      targetLockTechs = techList
      const claim = await claimWorkOrderTechLocks({
        holder: targetLockHolder,
        techs: targetLockTechs,
        toast,
      })
      if (!claim.ok) {
        throw Object.assign(new Error('TECH_LOCK_CLAIM_FAILED'), { code: 'TECH_LOCK_CLAIM_FAILED' })
      }
      targetLockLeaseId = claim.leaseId || null
    }

    if (isWorkOrderTarget && techList.length > 0) {
      if (liveTargetJob && !isFinishedStatusValue(liveTargetJob.Status || liveTargetJob.status)) {
        targetBaseline = liveTargetJob
        const existingTargetTechs = parseJobTechnicians(liveTargetJob)
        const mergedTargetTechs = restoreTechnicians(existingTargetTechs, techList)
        const nextTargetStatus = resolveAutoWaitingStatus({
          currentStatus: liveTargetJob.Status || liveTargetJob.status || 'IN_PROGRESS',
          technicians: mergedTargetTechs,
        })
        const targetHistory = appendStatusHistoryEntry(parseStatusHistory(liveTargetJob), nextTargetStatus, {
          nowIso,
          techNames: mergedTargetTechs,
        })
        const updatedTargetJob = {
          ...liveTargetJob,
          Status: nextTargetStatus,
          StatusHistory: targetHistory,
          Technicians: mergedTargetTechs.join(', '),
          ...(liveTargetJob.Tech !== undefined ? { Tech: mergedTargetTechs.join(', ') } : {}),
        }
        // CAS the target against its freshly-read version so a concurrent
        // target edit aborts (the source then rolls back) instead of clobber.
        savedTarget = await saveJob(updatedTargetJob, { expectedUpdatedAt: liveTargetJob.updated_at })
        targetSaved = true
        pendingUpdatedTargetJob = updatedTargetJob
      }
    }

    if (targetReqId && repairTargetContext) {
      const {
        matchedReq,
        currentReqStatus,
        repairWriteOptions,
        isOpenReq,
        canAutoAssign,
      } = repairTargetContext
      if (isOpenReq && canAutoAssign && techList.length > 0) {
        if (currentReqStatus === 'PENDING') {
          const assignedTech = techList.join(', ')
          const needsApprovalStamp = !matchedReq?.approved_by
          const res = await approveRepairRequest(
            matchedReq?.id || targetReqId,
            {
              status: 'APPROVED',
              technician_name: assignedTech,
              approval_notes: `[งานแทรก] ดึงช่าง ${assignedTech} จากเครื่อง ${sourceJob.MC || '-'}`,
              ...(needsApprovalStamp
                ? {
                    approved_by: user?.full_name || user?.username || 'หัวหน้างาน (งานแทรก)',
                    approved_at: new Date().toISOString(),
                  }
                : {
                    approved_by: matchedReq.approved_by,
                    approved_at: matchedReq.approved_at || new Date().toISOString(),
                  }),
            },
            // Status-guard the approve against the snapshot/live PENDING we
            // read: another device may have approved/rejected it since. No
            // `expectedUpdatedAt` here — the PENDING transition itself is the
            // guard, and the approve writer does not support it.
            { skipNotification: true, expectedStatus: 'PENDING' }
          )
          targetRepairModified = true
          const approvedRecord = res?.data || null
          updatedTargetRepairRecord = approvedRecord
          const woSyncRes = approvedRecord
            ? await syncRepairTargetWorkOrderRecord(approvedRecord, '[startInterruption] Repair target WO sync failed:')
            : { action: 'none' }
          if (woSyncRes?.action === 'failed') linkedWoRepairSyncFailed = true
          emitTargetRepairSyncChanged(approvedRecord, woSyncRes)
        } else {
          const nowIso = new Date().toISOString()
          const existingReqTechs = parseAssignedTechList(matchedReq?.technician_name || targetJob?.technicians || '')
          const mergedReqTechs = restoreTechnicians(existingReqTechs, techList)
          const nextReqStatus = currentReqStatus === 'WAITING_TECH' ? 'IN_PROGRESS' : currentReqStatus
          const patch = {
            technician_name: mergedReqTechs.join(', '),
            ...(nextReqStatus !== currentReqStatus ? { status: nextReqStatus } : {}),
            updated_at: nowIso,
          }
          if (nextReqStatus !== currentReqStatus && matchedReq) {
            const normReq = normalizeRepairRecord(matchedReq) || matchedReq
            const nextHist = appendStatusHistoryEntry(parseStatusHistory(normReq), nextReqStatus, {
              nowIso,
              techNames: patch.technician_name,
            })
            patch.problem_description = encodeRepairProblemDescription(normReq.problem_description || '', {
              ...buildRepairProblemDescriptionMeta(normReq),
              Design: normReq.Design,
              KI: normReq.KI,
              roll_no: normReq.roll_no || normReq.RollNo,
              priority: normReq.priority || 'ปกติ',
              repair_type: normReq.repair_type || 'COMPLEX',
              problem_cause: normReq.problem_cause,
              status_history: nextHist,
            })
          }
          const res = await updateRepairRequest(matchedReq?.id || targetReqId, patch, repairWriteOptions)
          targetRepairModified = true
          const updatedRecord = res?.data || (matchedReq ? { ...matchedReq, ...patch } : null)
          updatedTargetRepairRecord = updatedRecord
          const woSyncRes = updatedRecord
            ? await syncRepairTargetWorkOrderRecord(updatedRecord, '[startInterruption] Repair target WO sync failed:')
            : { action: 'none' }
          if (woSyncRes?.action === 'failed') linkedWoRepairSyncFailed = true
          emitTargetRepairSyncChanged(updatedRecord, woSyncRes)
        }
      }
    }

    // BUG-081 v2 step 5: commit the target/INTERRUPTION lease (rekeyed to the
    // persisted row aliases) after the target write/approval succeeded.
    if (targetLockLeaseId && targetLockHolder?.holderId) {
      const leaseId = targetLockLeaseId
      targetLockLeaseId = null
      const rekeyRecord =
        targetLockHolder.holderType === 'WORK_ORDER'
          ? (savedTarget || liveTargetJob || (isWorkOrderTarget ? targetJob : null))
          : (updatedTargetRepairRecord || repairTargetContext?.matchedReq || repairTargetContext?.repairTargetSource || null)
      const commitHolder = rekeyRecord
        ? mergeLockHolderWithRecord(targetLockHolder, rekeyRecord, targetLockHolder.holderType)
        : (targetLockHolder.holderId ? targetLockHolder : null)
      const holderToUse = commitHolder || targetLockHolder
      const commit = await commitWorkOrderTechLocks({
        holder: holderToUse,
        techs: targetLockTechs,
        leaseId,
        toast,
      })
      if (!commit.ok) {
        if (commit.leaseLost) {
          await releaseWorkOrderTechLocks({ holder: holderToUse, techs: targetLockTechs, leaseId })
          throw Object.assign(new Error(commit.error || 'TECH_LOCK_COMMIT_FAILED'), {
            code: 'TECH_LOCK_COMMIT_FAILED',
            leaseLost: true,
          })
        }
        // A4: only a truly targetless INTERRUPTION is protected by its active
        // log (the server rejects logs carrying target ids). Drop that lease so
        // it cannot linger as a stale row; if this cleanup also fails, the
        // server still resolves conflicts from the live interruption log.
        const targetlessInterruption = !newEntry?.target_job_id && !newEntry?.target_req_id
        if (commit.unavailable && holderToUse?.holderType === 'INTERRUPTION' && targetlessInterruption) {
          await releaseWorkOrderTechLocks({ holder: holderToUse, techs: targetLockTechs, leaseId })
        }
        // Unavailable commit keeps the saved rows; warn (commit helper already
        // toasted) and skip success/info without rolling the interruption back.
        if (linkedWoRepairSyncFailed) warnLinkedRepairSyncFailed()
        return
      }
    }

    setInterruptionTaskName('')

    // Reverse sync target & source WorkOrder statuses to linked repair requests only after all target updates succeed
    if (pendingUpdatedTargetJob) {
      syncWorkOrderToRepairRequest(pendingUpdatedTargetJob, {
        repairRequests,
        repairsLoaded,
        repairRequestApi,
        onRepairChanged,
      }).catch((err) => {
        console.warn('[startInterruption] Reverse sync target job warning:', err)
      })
    }
    if (!sourceRepairSynced) {
      syncWorkOrderToRepairRequest(updatedJob, {
        repairRequests,
        repairsLoaded,
        repairRequestApi,
        onRepairChanged,
      }).catch((err) => {
        console.warn('[startInterruption] Reverse sync source job warning:', err)
      })
    }

    // Push LINE notification directly to pulled technicians (Non-blocking)
    if (techList.length > 0) {
      notifyLineInterruptionAssigned({
        job: sourceJob,
        logEntry: newEntry,
        pulledTechs: techList,
        extra: { technicians, systemUsers },
      }).catch((err) => {
        console.warn('[startInterruption] LINE dispatch error:', err)
      })
    }

    if (linkedWoRepairSyncFailed) {
      warnLinkedRepairSyncFailed()
    } else {
      toast.info('เริ่มจับเวลางานแทรก', startNotice)
    }
    return newEntry.id
  } catch (err) {
    const lockClaimAbort = err?.code === 'TECH_LOCK_CLAIM_FAILED'
    const lockCommitAbort = err?.code === 'TECH_LOCK_COMMIT_FAILED'
    if (targetLockLeaseId && targetLockHolder?.holderId) {
      const leaseId = targetLockLeaseId
      await releaseWorkOrderTechLocks({
        holder: targetLockHolder,
        techs: targetLockTechs,
        leaseId,
      })
    }
    if (targetSaved && targetBaseline) {
      try {
        // CAS the target rollback against the version our own target save
        // produced, so a target edited after our save is left alone instead of
        // being clobbered by this compensation. A conflict here leaves the
        // target untouched (same lost-update guard the branch applies on the
        // source).
        await saveJob(targetBaseline, { expectedUpdatedAt: savedTarget?.updated_at })
      } catch (targetRollbackErr) {
        console.warn('[startInterruption] Rollback target job failed:', targetRollbackErr)
        // BUG-057: never silently leave the pulled technicians on the target
        // while the source is rolled back. Re-read the live target to adopt its
        // actual state; when it still holds a pulled technician (or the read
        // cannot prove otherwise), surface a warning naming them and the target.
        let targetAdopted = false
        let reportTarget = targetBaseline
        const liveTargetId =
          targetBaseline?.id || targetBaseline?._id || targetBaseline?.WO_ID ||
          targetBaseline?.Job_ID || targetBaseline?.['Job ID'] || null
        if (liveTargetId && typeof workOrderApi?.get === 'function') {
          try {
            const liveTargetAfterFailure = await workOrderApi.get(liveTargetId)
            if (liveTargetAfterFailure) {
              reportTarget = liveTargetAfterFailure
              targetAdopted = !freshSourceAlreadyHasPulledTechs(liveTargetAfterFailure, techList)
            } else {
              targetAdopted = true
            }
          } catch (readErr) {
            if (isMissingWorkOrderRowError(readErr)) {
              targetAdopted = true
            } else {
              console.warn('[startInterruption] Live target read after rollback failure failed:', readErr)
            }
          }
        }
        if (!targetAdopted) {
          const targetLabel =
            reportTarget?.WO_ID || reportTarget?.Job_ID || reportTarget?.['Job ID'] || reportTarget?.id || name
          const techNotice = techList.length > 0 ? techList.join(', ') : 'ช่าง'
          toast.warning(
            'ย้อนกลับงานเป้าหมายไม่สำเร็จ',
            `${techNotice} อาจยังอยู่ในงานเป้าหมาย ${targetLabel} กรุณาตรวจสอบและนำออกด้วยตนเอง`
          )
        }
      }
    }
    if (targetRepairModified && targetRepairBaseline) {
      const baseline = targetRepairBaseline
      const repairRollbackId =
        updatedTargetRepairRecord?.id ??
        updatedTargetRepairRecord?.request_no ??
        baseline.id ??
        baseline._id ??
        baseline.request_no ??
        targetRepairWriteId
      const baselineDescription = baseline.problem_description ?? baseline.raw_problem_description
      const rollbackPayload = {
        ...(baseline.status !== undefined ? { status: baseline.status } : {}),
        technician_name: baseline.technician_name ?? '',
        approval_notes: baseline.approval_notes ?? '',
        approved_by: baseline.approved_by ?? null,
        approved_at: baseline.approved_at ?? null,
        ...(baselineDescription !== undefined ? { problem_description: baselineDescription } : {}),
      }
      try {
        const rollbackResult = await updateRepairRequest(
          repairRollbackId,
          rollbackPayload,
          { expectedUpdatedAt: updatedTargetRepairRecord?.updated_at }
        )
        const restoredRecord = rollbackResult?.data || { ...baseline, ...rollbackPayload }
        if (typeof onRepairChanged === 'function') {
          try {
            onRepairChanged({ type: 'update', record: restoredRecord })
          } catch (notifyErr) {
            console.warn('[startInterruption] Repair notify after rollback failed:', notifyErr)
          }
        }
        try {
          await syncRepairWorkOrderRecord(restoredRecord, { createIfMissing: false }).catch((syncErr) => {
            console.warn('[startInterruption] Rollback target repair WO resync failed:', syncErr)
            return { action: 'none' }
          })
        } catch (syncErr) {
          console.warn('[startInterruption] Rollback target repair WO resync failed:', syncErr)
        }
      } catch (repairRollbackErr) {
        console.warn('[startInterruption] Rollback target repair request failed:', repairRollbackErr)
        const repairLabel =
          baseline.request_no || updatedTargetRepairRecord?.request_no || String(repairRollbackId || '')
        const techNotice = techList.length > 0 ? techList.join(', ') : 'ช่าง'
        toast.warning(
          'ย้อนกลับงานเป้าหมายไม่สำเร็จ',
          `${techNotice} อาจยังอยู่ในใบแจ้งซ่อม ${repairLabel} กรุณาตรวจสอบและนำออกด้วยตนเอง`
        )
      }
    }
    if (sourceSaved) {
      // BUG-010: the UI state restore does not belong inside the rollback try.
      // When the rollback fails the active log may still be live on the server,
      // so restoring the pre-start snapshot would hide a running interruption
      // and a retry could append a second active log. Re-read and adopt the
      // live row instead, and say so.
      let sourceRolledBack = false
      try {
        // Roll the source back through the version our own save produced, so
        // an edit made after it cannot be clobbered by this compensation.
        await saveJob(sourceJob, { expectedUpdatedAt: savedSource?.updated_at })
        sourceRolledBack = true
      } catch (rollbackErr) {
        console.warn('[startInterruption] Rollback source job failed:', rollbackErr)
      }
      if (sourceRolledBack) {
        setInterruptionJob(sourceJob)
        if (sourceLinkedToRepair) {
          try {
            const resync = await syncWorkOrderToRepairRequest(sourceJob, {
              repairRequests,
              repairsLoaded,
              repairRequestApi,
              onRepairChanged,
            })
            if (resync?.action === 'failed' || resync?.error) {
              console.warn('[startInterruption] Rollback source repair resync failed:', resync?.error)
            }
          } catch (resyncErr) {
            console.warn('[startInterruption] Rollback source repair resync failed:', resyncErr)
          }
        }
        if (sourceReleaseAttempted && sourceLockHolder?.holderId && techList.length > 0) {
          await reclaimSourceTechLocks({
            sources: [{ holder: sourceLockHolder, techs: techList }],
            toast,
          })
        }
      } else {
        const liveRead = await readLiveSourceJobResult({ job: interruptionJob, workOrderApi })
        // The reader falls back to the caller's snapshot when the read fails;
        // adopting that would hide the possibly-live log again. Keep the
        // running state in that case and let the warning do the talking.
        if (liveRead?.job && liveRead.job !== interruptionJob) {
          setInterruptionJob(liveRead.job)
        }
        toast.warning('ตรวจสอบสถานะงานแทรก', 'งานแทรกอาจเริ่มไปแล้ว กรุณาตรวจสอบ')
      }
    }
    if (!sourceSaved) {
      const handledDeleted = await handleDeletedWorkOrderWriteError({
        err,
        job: sourceJob || interruptionJob,
        workOrderApi,
        toast,
        onDeleted: () => setInterruptionJob(null),
      })
      if (handledDeleted) return
    }
    if (!lockClaimAbort && !lockCommitAbort) {
      toast.error('บันทึกงานแทรกไม่สำเร็จ', err?.message || String(err || ''))
    }
  } finally {
    inFlightInterruptionOps.delete(lockKey)
  }
}

async function releaseInterruptionTargets({
  stoppedEntry,
  pulledList = [],
  nowIso = new Date().toISOString(),
  allJobs = [],
  saveJob,
  repairRequests = [],
  repairsLoaded = null,
  repairRequestApi = null,
  onRepairChanged = null,
  workOrderApi = null,
}) {
  // Releasing a target is best-effort: a concurrent edit (CAS conflict) or any
  // other failure must never throw and fail the caller's stop/delete. Instead
  // it reports `skipped` so the caller can compensate (leave the source
  // technicians un-restored and warn the user).
  let released = false
  let woSkipped = false
  let repairSkipped = false
  let targetMissing = false
  let reason = null
  let targetReleasedVersion = undefined
  let targetSnapshot = null
  let targetRepairSnapshot = null
  let targetRepairReleasedVersion = undefined
  const releasedTargetLocks = []
  let woLockReleaseAllowed = false
  let repairLockReleaseAllowed = false
  const targetJobId = stoppedEntry?.target_job_id
  if (targetJobId && pulledList.length > 0 && typeof saveJob === 'function') {
    const snapshotTarget = (Array.isArray(allJobs) ? allJobs : []).find(
      (j) =>
        j &&
        (String(j.id ?? '') === String(targetJobId) ||
          String(j.Job_ID || '') === String(targetJobId) ||
          String(j['Job ID'] || '') === String(targetJobId) ||
          String(j.WO_ID || '') === String(targetJobId))
    )
    let targetWo = null
    let listProvedMissing = false
    if (snapshotTarget) {
      targetWo = await readLiveTargetJob({ targetJob: snapshotTarget, workOrderApi })
      if (!targetWo) targetMissing = true
    } else {
      // BUG-039: the target WO may be alive but absent from the page list (for
      // example after a failed post-create reload). Try get() by id first,
      // then fall back to list() because `target_job_id` may be a Job_ID/WO_ID
      // while get() queries the row id (uuid).
      if (typeof workOrderApi?.get === 'function') {
        try {
          targetWo = (await workOrderApi.get(targetJobId)) || null
        } catch (err) {
          console.warn('[releaseInterruptionTargets] Target job read failed:', err)
          targetWo = null
        }
      }
      if (!targetWo && typeof workOrderApi?.list === 'function') {
        try {
          const rows = await workOrderApi.list()
          if (Array.isArray(rows)) {
            targetWo = rows.find(
              (j) =>
                j &&
                (String(j.id ?? '') === String(targetJobId) ||
                  String(j.Job_ID || '') === String(targetJobId) ||
                  String(j['Job ID'] || '') === String(targetJobId) ||
                  String(j.WO_ID || '') === String(targetJobId))
            ) || null
            if (!targetWo) listProvedMissing = true
          }
        } catch (err) {
          console.warn('[releaseInterruptionTargets] Target job list fallback failed:', err)
          targetWo = null
        }
      }
    }
    if (!targetWo) {
      if (snapshotTarget) {
        // Live read proved the snapshot target row is gone.
        targetMissing = true
        woLockReleaseAllowed = true
      } else if (!snapshotTarget) {
        if (listProvedMissing) {
          // BUG-061: an authoritative list() succeeded without the target, so
          // it is provably deleted; restore the source instead of skipping.
          targetMissing = true
          woLockReleaseAllowed = true
        } else {
          woSkipped = true
          if (reason !== 'RECORD_CONFLICT') {
            reason = reason || 'TARGET_READ_FAILED'
          }
          console.warn('[releaseInterruptionTargets] Target job unresolved:', targetJobId)
        }
      }
    } else if (isFinishedStatusValue(targetWo.Status || targetWo.status)) {
      // Finished target rows are no longer active holders; their committed
      // locks are safe to terminal-release.
      woLockReleaseAllowed = true
    } else {
      const targetTechs = parseJobTechnicians(targetWo)
      const remainingTargetTechs = deductTechnicians(targetTechs, pulledList)
      if (remainingTargetTechs.length !== targetTechs.length) {
        const nextTargetStatus = resolveAutoWaitingStatus({
          currentStatus: targetWo.Status || targetWo.status || 'IN_PROGRESS',
          technicians: remainingTargetTechs,
        })
        const targetHistory = appendStatusHistoryEntry(parseStatusHistory(targetWo), nextTargetStatus, {
          nowIso,
          techNames: remainingTargetTechs,
        })
        const updatedTargetWo = {
          ...targetWo,
          Status: nextTargetStatus,
          StatusHistory: targetHistory,
          Technicians: remainingTargetTechs.join(', '),
          ...(targetWo.Tech !== undefined ? { Tech: remainingTargetTechs.join(', ') } : {}),
        }
        try {
          const savedTarget = await saveJob(updatedTargetWo, { expectedUpdatedAt: targetWo.updated_at })
          released = true
          woLockReleaseAllowed = true
          targetReleasedVersion = savedTarget?.updated_at
          targetSnapshot = targetWo
        } catch (err) {
          const code = err?.code || 'TARGET_SAVE_FAILED'
          let targetGone = false
          if (code === 'RECORD_CONFLICT') {
            // BUG-058: a zero-row CAS maps to RECORD_CONFLICT. Re-read the
            // target to distinguish a deleted row (restore source) from a
            // genuine concurrent edit (skip + warn).
            const refreshed = await readLiveTargetJob({ targetJob: targetWo, workOrderApi })
            if (!refreshed) targetGone = true
          }
          if (targetGone) {
            targetMissing = true
            woLockReleaseAllowed = true
          } else {
            woSkipped = true
            woLockReleaseAllowed = false
            if (reason !== 'RECORD_CONFLICT') {
              reason = code === 'RECORD_CONFLICT' ? 'RECORD_CONFLICT' : code
            }
          }
          console.warn('[releaseInterruptionTargets] Target job release skipped:', err)
        }
        if (released) {
          // Awaited so a linked repair request no longer holds the pulled
          // technicians before the caller claims the source locks (BUG-081 v2
          // live scan reads repair_requests). A failed sync cannot be ignored:
          // the linked RR would still hold the tech (especially on pool-return,
          // which never claims the source), so restore the target row and skip
          // the release instead of reporting success.
          let targetSyncFailed = false
          try {
            const targetSyncResult = await syncWorkOrderToRepairRequest(updatedTargetWo, {
              repairRequests,
              repairsLoaded,
              repairRequestApi,
              onRepairChanged,
            })
            if (targetSyncResult?.action === 'failed' || targetSyncResult?.error) {
              console.warn(
                '[releaseInterruptionTargets] Target reverse sync warning:',
                targetSyncResult?.error || targetSyncResult?.action
              )
              targetSyncFailed = true
            }
          } catch (err) {
            console.warn('[releaseInterruptionTargets] Target reverse sync warning:', err)
            targetSyncFailed = true
          }
          if (targetSyncFailed) {
            woSkipped = true
            woLockReleaseAllowed = false
            if (reason !== 'RECORD_CONFLICT') reason = reason || 'TARGET_SYNC_FAILED'
            try {
              const restoreVersion = targetReleasedVersion
              await saveJob(targetWo, { expectedUpdatedAt: restoreVersion })
              released = false
              targetReleasedVersion = undefined
              targetSnapshot = null
            } catch (restoreErr) {
              console.warn('[releaseInterruptionTargets] Restore target WO after sync failure failed:', restoreErr)
            }
          }
        }
      } else {
        // The target row no longer holds the pulled technicians (already
        // released), so its committed locks are safe to terminal-release.
        woLockReleaseAllowed = true
      }
    }
    // BUG-081 v2: terminal release committed target locks for the pulled techs
    // only when the row release succeeded or the target is proven already
    // released/missing/finished. Skipped conflict/save/read failures keep the
    // lock because the target row may still be the active holder.
    if (woLockReleaseAllowed) {
      const targetLockHolder = resolveReleasedTargetLockHolder({
        holderType: 'WORK_ORDER',
        record: targetWo || snapshotTarget,
        fallbackId: targetJobId,
      })
      if (targetLockHolder?.holderId) {
        await releaseWorkOrderTechLocks({ holder: targetLockHolder, techs: pulledList })
        releasedTargetLocks.push({
          holderType: 'WORK_ORDER',
          holder: targetLockHolder,
          techs: pulledList,
        })
      }
    }
  }

  const targetReqId = stoppedEntry?.target_req_id
  // Release the repair target whenever it is present, independent of the
  // work-order target: an interruption can be started against BOTH a work
  // order and a repair request, and both must be released when it stops. The
  // old `!targetJobId` gate only released the work order and stranded the
  // technicians on the repair request.
  if (targetReqId && pulledList.length > 0) {
    let candidates = Array.isArray(repairRequests) ? repairRequests : []
    const targetKey = String(targetReqId).trim().toUpperCase()
    const findTargetReq = (list) =>
      (Array.isArray(list) ? list : []).find(
        (r) =>
          r &&
          (String(r.id ?? '').trim().toUpperCase() === targetKey ||
            String(r.request_no || '').trim().toUpperCase() === targetKey)
      ) || null
    let snapshotReq = findTargetReq(candidates)
    let listChecked = false
    let listReadFailed = false
    // BUG-038: `target_req_id` can hold either the row id or its request_no.
    // Fall back to `list()` whenever the page list misses so a request_no
    // target still resolves before declaring it missing.
    if (!snapshotReq && repairRequestApi && typeof repairRequestApi.list === 'function') {
      try {
        const fetched = await repairRequestApi.list()
        if (Array.isArray(fetched)) {
          candidates = fetched
          snapshotReq = findTargetReq(fetched)
          listChecked = true
        } else {
          listReadFailed = true
        }
      } catch (err) {
        listReadFailed = true
        console.warn('[releaseInterruptionTargets] Target repair request list fallback failed:', err)
      }
    }
    const liveReqRead = await readLiveRepairRequest({
      repairRequest: snapshotReq,
      repairRequestApi,
    })
    const liveReqMissing = liveReqRead === MISSING_LIVE_REPAIR_REQUEST
    let matchedReq = liveReqMissing ? null : (liveReqRead || snapshotReq)
    // BUG-011: the page list (or a failed list()) may not carry the recorded
    // target. Resolve `target_req_id` by id before declaring the release done;
    // an unresolved target means the technician may still be on it, so the
    // caller must warn instead of claiming a successful stop. A definitely
    // missing row is distinct from a transient read failure: only the former
    // proves no leg still holds the technicians.
    let unresolvedReason = liveReqMissing ? 'TARGET_NOT_FOUND' : 'TARGET_READ_FAILED'
    if (!matchedReq && !liveReqMissing) {
      const readById =
        typeof repairRequestApi?.getById === 'function'
          ? (id) => repairRequestApi.getById(id)
          : typeof repairRequestApi?.get === 'function'
            ? (id) => repairRequestApi.get(id)
            : null
      const targetKeyIsReqNo =
        typeof targetReqId === 'string' && /^RR\d|^REQ-/i.test(targetReqId.trim())
      let byIdAttempted = false
      let byIdFailed = false
      if (readById) {
        byIdAttempted = true
        try {
          matchedReq = (await readById(targetReqId)) || null
        } catch (err) {
          // An id-only get() probe on a request_no-shaped key can fail with a
          // type/format error; when list() already succeeded authoritatively,
          // that probe must not downgrade the missing classification.
          const ignoreProbeFailure = listChecked && targetKeyIsReqNo
          if (!isMissingWorkOrderRowError(err) && !ignoreProbeFailure) byIdFailed = true
          console.warn('[releaseInterruptionTargets] Target repair request read by id failed:', err)
        }
      }
      // Only classify the target as missing when at least one live lookup was
      // actually performed (successful list() or attempted by-id read), and
      // neither lookup failed transiently.
      if (!matchedReq && !listReadFailed && !byIdFailed && (listChecked || byIdAttempted)) {
        unresolvedReason = 'TARGET_NOT_FOUND'
      }
    }
    const reqStatus = String(matchedReq?.status || '').trim().toUpperCase()
    if (!matchedReq) {
      if (unresolvedReason === 'TARGET_NOT_FOUND') {
        // BUG-036: a provably deleted repair target no longer holds the
        // technicians, so it must not suppress restoring them to the source.
        targetMissing = true
        repairLockReleaseAllowed = true
      } else {
        repairSkipped = true
        repairLockReleaseAllowed = false
      }
      if (reason !== 'RECORD_CONFLICT') {
        reason = reason || unresolvedReason
      }
      console.warn('[releaseInterruptionTargets] Target repair request unresolved:', targetReqId, unresolvedReason)
    }
    if (matchedReq && !isOpenRepairStatus(reqStatus)) {
      // Finished/closed repair rows are no longer active holders.
      repairLockReleaseAllowed = true
    }
    if (matchedReq && isOpenRepairStatus(reqStatus)) {
      const reqTechs = parseAssignedTechList(matchedReq.technician_name || '')
      const remainingReqTechs = deductTechnicians(reqTechs, pulledList)
      if (remainingReqTechs.length !== reqTechs.length) {
        // One open-status rule: paused targets keep their paused status when a
        // technician is pulled; only an active target whose last technician is
        // pulled falls back to WAITING_TECH.
        const isActiveStatus = reqStatus === 'APPROVED' || reqStatus === 'IN_PROGRESS'
        const nextReqStatus = isActiveStatus && remainingReqTechs.length === 0 ? 'WAITING_TECH' : reqStatus
        const updateId = matchedReq.id || matchedReq.request_no
        const updatePayload = {
          status: nextReqStatus,
          technician_name: remainingReqTechs.join(', '),
          updated_at: nowIso,
        }
        if (nextReqStatus !== reqStatus) {
          const normReq = normalizeRepairRecord(matchedReq) || matchedReq
          const nextHist = appendStatusHistoryEntry(parseStatusHistory(normReq), nextReqStatus, {
            nowIso,
            techNames: updatePayload.technician_name,
          })
          updatePayload.problem_description = encodeRepairProblemDescription(normReq.problem_description || '', {
            ...buildRepairProblemDescriptionMeta(normReq),
            Design: normReq.Design,
            KI: normReq.KI,
            roll_no: normReq.roll_no || normReq.RollNo,
            priority: normReq.priority || 'ปกติ',
            repair_type: normReq.repair_type || 'COMPLEX',
            problem_cause: normReq.problem_cause,
            status_history: nextHist,
          })
        }
        try {
          const res = await updateRepairRequest(updateId, updatePayload, { expectedUpdatedAt: matchedReq?.updated_at })
          const savedRepair = res?.data
          const updatedRecord = savedRepair || { ...matchedReq, ...updatePayload }
          // A successful repair release arms the source-conflict retry. The
          // released flag is unconditional; the version is only filled in when
          // no work-order branch already captured one (repair-only release), so
          // a dual-target release keeps the WO version the compensation CAS is
          // guarded with — overwriting it with the repair row's version would
          // strand the WO's technicians on neither record after a double source
          // conflict. BUG-034 also captures the pre-release repair row + its
          // produced version so a repair-only (or dual) release can be
          // compensated when the source save fails.
          released = true
          repairLockReleaseAllowed = true
          if (targetReleasedVersion === undefined) targetReleasedVersion = savedRepair?.updated_at
          targetRepairSnapshot = matchedReq
          targetRepairReleasedVersion = savedRepair?.updated_at ?? updatedRecord?.updated_at
          const woSyncRes = await syncRepairTargetWorkOrderRecord(updatedRecord, '[releaseInterruptionTargets] Repair target WO sync failed:')
          if (typeof onRepairChanged === 'function') {
            onRepairChanged({
              type: 'update',
              record: updatedRecord,
              woSyncAction: woSyncRes?.action || 'none',
              ...(woSyncRes?.error ? { error: woSyncRes.error } : {}),
            })
          }
        } catch (rrErr) {
          const code = rrErr?.code || 'REPAIR_RELEASE_FAILED'
          let targetGone = false
          if (code === 'RECORD_CONFLICT') {
            // BUG-058: a zero-row repair CAS maps to RECORD_CONFLICT. Re-read
            // the target so a deleted row restores the source while a genuine
            // concurrent edit still skips and warns.
            const probeId = matchedReq?.id ?? matchedReq?.request_no ?? targetReqId
            const readById =
              typeof repairRequestApi?.getById === 'function'
                ? (id) => repairRequestApi.getById(id)
                : typeof repairRequestApi?.get === 'function'
                  ? (id) => repairRequestApi.get(id)
                  : null
            if (readById && probeId) {
              try {
                const fresh = await readById(probeId)
                if (!fresh) targetGone = true
              } catch (readErr) {
                if (isMissingWorkOrderRowError(readErr)) targetGone = true
                else console.warn('[releaseInterruptionTargets] Target repair request re-read failed:', readErr)
              }
            } else if (typeof repairRequestApi?.list === 'function') {
              try {
                const rows = await repairRequestApi.list()
                if (Array.isArray(rows)) {
                  const probeKey = String(probeId ?? '').trim().toUpperCase()
                  const stillThere = rows.some(
                    (r) =>
                      r &&
                      (String(r.id ?? '').trim().toUpperCase() === probeKey ||
                        String(r.request_no ?? '').trim().toUpperCase() === probeKey ||
                        String(r.id ?? '').trim().toUpperCase() === targetKey ||
                        String(r.request_no ?? '').trim().toUpperCase() === targetKey)
                  )
                  if (!stillThere) targetGone = true
                }
              } catch (readErr) {
                console.warn('[releaseInterruptionTargets] Target repair request list re-read failed:', readErr)
              }
            }
          }
          if (targetGone) {
            targetMissing = true
            repairLockReleaseAllowed = true
          } else {
            repairSkipped = true
            repairLockReleaseAllowed = false
            if (reason !== 'RECORD_CONFLICT') {
              reason = code === 'RECORD_CONFLICT' ? 'RECORD_CONFLICT' : (reason || code)
            }
          }
          console.warn('[releaseInterruptionTargets] Target repair release skipped:', rrErr)
        }
      } else {
        // The repair target no longer holds the pulled technicians (already
        // released), so its committed locks are safe to terminal-release.
        repairLockReleaseAllowed = true
      }
    }
    // BUG-081 v2: terminal release committed repair target locks for the
    // pulled techs only when the row release succeeded or the target is proven
    // already released/missing/finished. Skipped conflict/save/read failures
    // keep the lock because the repair row may still be the active holder.
    if (repairLockReleaseAllowed) {
      const repairLockHolder = resolveReleasedTargetLockHolder({
        holderType: 'REPAIR',
        record: matchedReq || snapshotReq,
        fallbackId: targetReqId,
      })
      if (repairLockHolder?.holderId) {
        await releaseWorkOrderTechLocks({ holder: repairLockHolder, techs: pulledList })
        releasedTargetLocks.push({
          holderType: 'REPAIR',
          holder: repairLockHolder,
          techs: pulledList,
        })
      }
    }
  }

  return {
    released,
    woSkipped,
    repairSkipped,
    targetMissing,
    skipped: woSkipped || repairSkipped,
    reason,
    targetReleasedVersion,
    targetSnapshot,
    targetRepairSnapshot,
    targetRepairReleasedVersion,
    releasedTargetLocks,
  }
}

// Build the stopped source payload from a source row. The release outcome
// (`releaseSkipped`) is already known: it decides both `returned_to_pool` and
// whether the pulled technicians are restored onto the source.
function buildStoppedSourceJob({ sourceJob, logId, returnTechsToJob, releaseSkipped, nowIso }) {
  const currentLogs = getJobInterruptions(sourceJob)
  const activeLogs = currentLogs.filter((log) => log?.is_active && !log?.end_time)
  const legacyTarget = !logId && activeLogs.length === 1 ? activeLogs[0] : null
  let stoppedEntry = null
  const updatedLogs = currentLogs.map((log) => {
    const isMatch = logId
      ? log.id === logId && !isStoppedInterruptionLog(log)
      : Boolean(legacyTarget && log === legacyTarget)
    if (isMatch) {
      const startRaw = log.start_time || log.created_at
      // BUG-063: clamp end_time/resumed_at to the start (same rule as
      // closeActiveInterruptionsAt) so future-skewed starts never invert.
      const { startMs, effectiveEndIso, effectiveEndMs } = resolveClampedInterruptionInterval(startRaw, nowIso)
      const diffMs = Number.isFinite(startMs) && Number.isFinite(effectiveEndMs) ? Math.max(0, effectiveEndMs - startMs) : 0
      const duration_minutes = Math.floor(diffMs / (1000 * 60))
      const duration_hours = Math.round((duration_minutes / 60) * 100) / 100
      stoppedEntry = {
        ...log,
        end_time: effectiveEndIso,
        resumed_at: effectiveEndIso,
        duration_minutes,
        duration_hours,
        returned_to_pool: !returnTechsToJob && !releaseSkipped,
        is_active: false,
      }
      return stoppedEntry
    }
    return log
  })

  let updatedJob = { ...sourceJob, Interruption_Logs: updatedLogs }

  // If returning technicians back to original job, flip WAITING_TECH -> IN_PROGRESS automatically
  const stoppedPulledTechs = parseAssignedTechList(stoppedEntry?.pulled_techs || stoppedEntry?.technicians || [])
  if (returnTechsToJob && !releaseSkipped && stoppedPulledTechs.length) {
    const currentTechs = parseJobTechnicians(sourceJob)
    const restoredTechs = restoreTechnicians(currentTechs, stoppedPulledTechs)
    const nextStatus = resolveAutoWaitingStatus({
      currentStatus: sourceJob.Status || sourceJob.status || 'IN_PROGRESS',
      technicians: restoredTechs,
    })
    const nextHistory = appendStatusHistoryEntry(parseStatusHistory(sourceJob), nextStatus, {
      nowIso,
      techNames: restoredTechs,
    })
    updatedJob = {
      ...updatedJob,
      Status: nextStatus,
      StatusHistory: nextHistory,
      Technicians: restoredTechs.join(', '),
      ...(sourceJob.Tech !== undefined ? { Tech: restoredTechs.join(', ') } : {}),
    }
  } else if (returnTechsToJob && releaseSkipped) {
    // The target release was skipped: technicians stay on the target. Keep the
    // source technicians/status as-is, but flip to WAITING_TECH when none remain.
    if (parseJobTechnicians(sourceJob).length === 0) {
      updatedJob = { ...updatedJob, Status: 'WAITING_TECH' }
    }
  }

  return { updatedJob, stoppedEntry }
}

// After a source CAS conflict whose target was already released, the retry
// rebuilds the stop payload from the fresh row. Require the fresh `stoppedEntry`
// to be the SAME entry the caller originally matched: a concurrent stopper or
// deleter already settled the technician accounting, so a no-op full-row save
// (and, on the no-logId legacy path, stopping a *different* still-active entry)
// must never slip through. Named path -> same `id`; legacy path -> same `id`
// when present, else the same `start_time`/`created_at` the duration anchors to.
function isSameStoppedEntry(original, fresh, logId) {
  if (!original || !fresh) return false
  if (logId) return String(original.id ?? '') === String(fresh.id ?? '')
  if (original.id || fresh.id) return String(original.id ?? '') === String(fresh.id ?? '')
  const origTime = original.start_time ?? original.created_at
  const freshTime = fresh.start_time ?? fresh.created_at
  if (origTime && freshTime) return String(origTime) === String(freshTime)
  return false
}

// Identifies whether a fresh sync still carries the exact open log entry that
// a caller is mutating (used by delete source-conflict compensation guards).
function isSameOpenInterruptionLog(original, candidate) {
  if (!original || !candidate || isStoppedInterruptionLog(candidate)) return false
  if (original.id != null || candidate.id != null) {
    return String(original.id ?? '') === String(candidate.id ?? '')
  }
  if (original.timestamp != null || candidate.timestamp != null) {
    return String(original.timestamp ?? '') === String(candidate.timestamp ?? '')
  }
  const origStart = original.start_time ?? original.created_at
  const candStart = candidate.start_time ?? candidate.created_at
  if (origStart || candStart) return String(origStart ?? '') === String(candStart ?? '')
  const origName = String(original.task_name ?? '')
  return Boolean(origName) && origName === String(candidate.task_name ?? '')
}

// BUG-035: a concurrent winner may have already stopped the entry and restored
// the pulled technicians to the source. In that case compensating the target
// snapshot would re-add them to the target as well (double assignment).
function freshSourceAlreadyHasPulledTechs(freshJob, pulledList) {
  if (!freshJob) return false
  const freshTechs = parseAssignedTechList(parseJobTechnicians(freshJob))
  const pulled = parseAssignedTechList(pulledList)
  if (pulled.length === 0) return false
  return pulled.some((name) => freshTechs.includes(name))
}

// One warning shape for every failed target compensation branch so the
// affected technicians are always named (BUG-034).
function warnCompensationFailure({ toast, pulledList = [] }) {
  const techNames = parseAssignedTechList(pulledList)
  const techNotice = techNames.length > 0 ? techNames.join(', ') : 'ช่าง'
  toast.warning('คืนช่างกลับงานเป้าหมายไม่สำเร็จ', `${techNotice} อาจไม่ถูกผูกกับงานใด กรุณาตรวจสอบด้วยตนเอง`)
}

// After a successful work-order target release whose source save kept
// conflicting, put the pulled technicians back on the target so they are not
// stranded on neither record. CAS against the version our own release
// produced: a target edited after the release is left alone (warn only).
async function compensateTargetRelease({
  targetSnapshot,
  targetReleasedVersion,
  targetRepairSnapshot = null,
  targetRepairReleasedVersion,
  saveJob,
}) {
  let allCompensated = true
  let woCompensated = false
  let repairCompensated = false
  if (targetSnapshot && targetReleasedVersion !== undefined && typeof saveJob === 'function') {
    try {
      await saveJob(targetSnapshot, { expectedUpdatedAt: targetReleasedVersion })
      woCompensated = true
    } catch (err) {
      console.warn('[stopInterruption] Compensation re-add of pulled techs failed:', err)
      allCompensated = false
    }
  }
  if (targetRepairSnapshot) {
    const repairId = targetRepairSnapshot.id ?? targetRepairSnapshot.request_no
    const payload = {
      ...(targetRepairSnapshot.status !== undefined ? { status: targetRepairSnapshot.status } : {}),
      ...(targetRepairSnapshot.technician_name !== undefined
        ? { technician_name: targetRepairSnapshot.technician_name }
        : {}),
      ...(targetRepairSnapshot.problem_description !== undefined
        ? { problem_description: targetRepairSnapshot.problem_description }
        : {}),
    }
    try {
      await updateRepairRequest(repairId, payload, { expectedUpdatedAt: targetRepairReleasedVersion })
      repairCompensated = true
    } catch (err) {
      console.warn('[stopInterruption] Compensation re-add of pulled techs to repair request failed:', err)
      allCompensated = false
    }
  }
  return { allCompensated, woCompensated, repairCompensated }
}

// Was `const handleStopInterruption = async (logId) => {...}`.
export async function stopInterruption({
  interruptionJob,
  canEdit = true,
  logId,
  returnTechsToJob = true,
  allJobs = [],
  saveJob,
  setInterruptionJob,
  toast,
  repairRequests = [],
  repairsLoaded = null,
  repairRequestApi = null,
  onRepairChanged = null,
  workOrderApi = null,
}) {
  if (!interruptionJob || !canEdit) return
  const lockKey = getInterruptionLockKey(interruptionJob)
  if (inFlightInterruptionOps.has(lockKey)) return
  inFlightInterruptionOps.add(lockKey)
  let sourceJob = interruptionJob
  let sourceSaved = false
  let savedSource = null
  let sourceLockHolder = null
  let sourceLockTechs = []
  let sourceLockLeaseId = null
  let interruptionLockHolder = null
  let reclaimInterruptionLockOnAbort = null
  let releasedTargetLocks = []
  let lockReclaimFailed = false
  try {
    // `liveVersion` is undefined unless a live row was actually read, so a
    // missing API or failed read keeps today's absolute-save behavior.
    const liveRead = await readLiveSourceJobResult({ job: interruptionJob, workOrderApi })
    // The row was deleted by another device: a snapshot save would recreate it.
    if (liveRead.missing) {
      toast.warning('ใบสั่งงานถูกลบไปแล้ว', 'รายการนี้ถูกลบโดยผู้ใช้อื่น จึงไม่สามารถบันทึกได้ กรุณารีเฟรชข้อมูล')
      setInterruptionJob(null)
      return
    }
    sourceJob = liveRead.job
    const sourceVersion = liveRead.liveVersion
    const currentLogs = getJobInterruptions(sourceJob)
    const now = new Date()
    const nowIso = now.toISOString()

    const activeLogs = currentLogs.filter((log) => log?.is_active && !log?.end_time)
    if (!logId && activeLogs.length > 1) {
      return toast.warning(
        'กรุณาเลือกรายการงานแทรก',
        'มีงานแทรกที่ยังเปิดอยู่หลายรายการ กรุณาเลือกอันที่จะหยุด'
      )
    }
    // Idempotent per-entry stop: when the caller names an entry, the live row
    // decides. If that entry is already stopped (another device won the race),
    // rewriting it would stretch the duration, move end_time and duplicate the
    // status history — report "already stopped" and save nothing instead.
    if (logId) {
      const namedLogs = currentLogs.filter((log) => log?.id === logId)
      if (namedLogs.length > 0 && namedLogs.every(isStoppedInterruptionLog)) {
        setInterruptionJob?.(sourceJob)
        return toast.info('งานแทรกนี้ถูกหยุดไปแล้ว', 'มีอุปกรณ์อื่นหยุดงานแทรกนี้แล้ว ไม่ต้องบันทึกซ้ำ')
      }
    }
    const legacyTarget = !logId && activeLogs.length === 1 ? activeLogs[0] : null

    // Identify the entry about to stop so its target can be released FIRST
    // (on both return paths) before the source is saved.
    const matchedLog = logId
      ? (currentLogs.find((log) => log?.id === logId && !isStoppedInterruptionLog(log)) || null)
      : legacyTarget

    // Stop guard: the caller named an entry the live row no longer carries (or
    // the legacy resolution matched nothing). The "already stopped" return above
    // covers an existing-but-inactive entry; reaching here with no match means
    // it was deleted since render. `matchedLog` is the entry `buildStoppedSourceJob`
    // turns into `stoppedEntry`, so a null here is a null stoppedEntry. Saving
    // would be a destructive no-op full-row write and the success toast would be
    // a lie — report the missing entry and return before any release or save.
    if (!matchedLog) {
      setInterruptionJob?.(sourceJob)
      return toast.info('ไม่พบรายการงานแทรก', 'รายการนี้อาจถูกลบไปแล้ว')
    }

    const pulledList = parseAssignedTechList(matchedLog?.pulled_techs || matchedLog?.technicians || [])
    const hasTargetRelease = pulledList.length > 0

    let releaseResult = {
      released: false,
      skipped: false,
      targetMissing: false,
      reason: null,
      targetReleasedVersion: undefined,
      targetSnapshot: null,
      targetRepairSnapshot: null,
      targetRepairReleasedVersion: undefined,
      releasedTargetLocks: [],
    }

    // Remove pulled_techs from the target Work Order / Repair Request if they were transferred there on start.
    // Release the target BEFORE the source save on both return paths: a skipped
    // release (concurrent edit) must never also restore them back onto the
    // source, or the same technicians would end up double-assigned; on the pool
    // path it also means the entry cannot claim returned_to_pool.
    if (hasTargetRelease) {
      releaseResult = await releaseInterruptionTargets({
        stoppedEntry: matchedLog,
        pulledList,
        nowIso,
        allJobs,
        saveJob,
        repairRequests,
        repairsLoaded,
        repairRequestApi,
        onRepairChanged,
        workOrderApi,
      })
    }
    releasedTargetLocks = releaseResult.releasedTargetLocks || []

    // BUG-081 v2: a no-target interruption holds an INTERRUPTION lock keyed by
    // the log id; a targetless log that was later linked to a created work
    // order can also still carry that lock. Release it after the target release
    // and before the source restore claim/save (both pool-return and
    // return-to-source paths). Only no-target logs are reclaimed on abort; a
    // linked log's restored target owns the locks from that point on.
    const isNoTargetLog = !matchedLog?.target_job_id && !matchedLog?.target_req_id
    if (pulledList.length > 0 && (!releaseResult.skipped || isNoTargetLog)) {
      const logLockHolder = resolveInterruptionLogLockHolder(matchedLog, sourceJob)
      if (logLockHolder?.holderId) {
        await releaseWorkOrderTechLocks({ holder: logLockHolder, techs: pulledList })
        if (isNoTargetLog) {
          interruptionLockHolder = logLockHolder
          reclaimInterruptionLockOnAbort = async () => {
            await reclaimSourceTechLocks({
              sources: [{ holder: interruptionLockHolder, techs: pulledList }],
              toast,
            })
          }
        }
      }
    }

    const built = buildStoppedSourceJob({
      sourceJob,
      logId,
      returnTechsToJob,
      releaseSkipped: releaseResult.skipped,
      nowIso,
    })
    let updatedJob = built.updatedJob
    const stoppedEntry = built.stoppedEntry

    // CAS the source write against the version just read. A concurrent edit
    // after a successful work-order target release is retried once from the
    // fresh row before compensating; otherwise it aborts instead of silently
    // overwriting the concurrent winner.
    const releasedForThisStop =
      releaseResult.released &&
      (releaseResult.targetReleasedVersion !== undefined ||
        releaseResult.targetRepairReleasedVersion !== undefined ||
        Boolean(releaseResult.targetRepairSnapshot))
    // BUG-003: any source-save/source-claim failure after a successful target
    // release must put the pulled technicians back on the target, or they end
    // up on neither record. A `TARGET_NOT_FOUND` skip proves the repair leg no
    // longer exists, so the released WO leg can be compensated; a transient
    // read/write skip may still hold the technicians and must not be
    // compensated (no double assignment).
    const canCompensateFailedSourceSave =
      releasedForThisStop &&
      (!releaseResult.skipped || releaseResult.reason === 'TARGET_NOT_FOUND')
    const compensateTargetAndRestoreLocks = async () => {
      const compensation = await compensateTargetRelease({
        targetSnapshot: releaseResult.targetSnapshot,
        targetReleasedVersion: releaseResult.targetReleasedVersion,
        targetRepairSnapshot: releaseResult.targetRepairSnapshot,
        targetRepairReleasedVersion: releaseResult.targetRepairReleasedVersion,
        saveJob,
      })
      const lockSources = releasedTargetLocks
        .filter((lock) =>
          lock.holderType === 'WORK_ORDER'
            ? compensation.woCompensated
            : (lock.holderType === 'REPAIR' ? compensation.repairCompensated : false)
        )
        .map((lock) => ({ holder: lock.holder, techs: lock.techs }))
      if (lockSources.length > 0) {
        const reclaimed = await reclaimSourceTechLocks({
          sources: lockSources,
          toast,
          warningTitle: 'คืนช่างกลับงานเป้าหมายไม่สำเร็จ',
        })
        if (reclaimed?.failedTechs?.length > 0) lockReclaimFailed = true
      }
      return compensation.allCompensated
    }
    const compensateAfterFailedSourceSave = async () => {
      const compensated = await compensateTargetAndRestoreLocks()
      if (!compensated) {
        warnCompensationFailure({ toast, pulledList })
      }
      return compensated
    }

    // BUG-081 v2: return-to-source claims the source holder locks for the
    // returned techs BEFORE the source restore save (only when the restored
    // row will be IN_PROGRESS). A busy/unavailable claim aborts without saving
    // the source restore; the source stays WAITING_TECH and the already
    // released target is compensated instead of leaving techs on neither row.
    const returnedLockTechs = parseAssignedTechList(stoppedEntry?.pulled_techs || stoppedEntry?.technicians || [])
    const willRestoreSource =
      returnTechsToJob &&
      !releaseResult.skipped &&
      returnedLockTechs.length > 0
    if (
      willRestoreSource &&
      returnedLockTechs.length > 0 &&
      canonicalizeTimelineStatus(updatedJob.Status || updatedJob.status) === 'IN_PROGRESS'
    ) {
      sourceLockHolder = resolveWorkOrderLockHolder(sourceJob || interruptionJob, 'WORK_ORDER')
      sourceLockTechs = returnedLockTechs
      if (sourceLockHolder?.holderId) {
        const claim = await claimWorkOrderTechLocks({
          holder: sourceLockHolder,
          techs: sourceLockTechs,
          toast,
        })
        if (!claim.ok) {
          const compensated = canCompensateFailedSourceSave
            ? await compensateAfterFailedSourceSave()
            : false
          if (!compensated) await reclaimInterruptionLockOnAbort?.()
          return
        }
        sourceLockLeaseId = claim.leaseId || null
      }
    }
    const releaseSourceLease = async () => {
      if (!sourceLockLeaseId) return
      const leaseId = sourceLockLeaseId
      sourceLockLeaseId = null
      if (sourceLockHolder?.holderId) {
        await releaseWorkOrderTechLocks({
          holder: sourceLockHolder,
          techs: sourceLockTechs,
          leaseId,
        })
      }
    }
    const commitSourceLease = async (rowForRekey = null) => {
      if (!sourceLockLeaseId) return { ok: true }
      const leaseId = sourceLockLeaseId
      sourceLockLeaseId = null
      if (!sourceLockHolder?.holderId) return { ok: true }
      const commitHolder = rowForRekey
        ? mergeLockHolderWithRecord(sourceLockHolder, rowForRekey, 'WORK_ORDER')
        : sourceLockHolder
      const commit = await commitWorkOrderTechLocks({
        holder: commitHolder,
        techs: sourceLockTechs,
        leaseId,
        toast,
      })
      if (commit.ok) return { ok: true }
      if (commit.leaseLost) {
        await releaseWorkOrderTechLocks({
          holder: commitHolder,
          techs: sourceLockTechs,
          leaseId,
        })
        return { ok: false, leaseLost: true }
      }
      // Unavailable: keep the pending lease untouched so it protects until TTL.
      return { ok: false, unavailable: true }
    }

    let sourceSaveSucceeded = false
    try {
      savedSource = await saveJob(updatedJob, { expectedUpdatedAt: sourceVersion })
      sourceSaveSucceeded = true
    } catch (err) {
      await releaseSourceLease()
      if (err?.code !== 'RECORD_CONFLICT') {
        if (canCompensateFailedSourceSave) {
          await compensateAfterFailedSourceSave()
        }
        throw err
      }
      if (!releasedForThisStop) throw createWorkOrderConflictError()
      // The target was released but the source save conflicted: re-read the
      // source and retry once, rebuilding the payload from the fresh logs.
      const freshRead = await readLiveSourceJobResult({ job: interruptionJob, workOrderApi })
      if (!freshRead.liveVersion) {
        // The re-read failed (or the row carries no version): retrying would
        // fall back to the snapshot absolute save and silently clobber the
        // concurrent winner (or resurrect a deleted source). Compensate the
        // already-released target and abort instead. A partially released
        // target (one leg released, another skipped) must not be compensated —
        // the un-released leg still holds the techs, so re-adding them to the
        // released WO snapshot would double-assign them. Warn instead. The one
        // exception is a definitely-missing repair target (`TARGET_NOT_FOUND`):
        // that leg no longer holds the technicians, so the released WO leg can
        // still be compensated.
        if (releaseResult.skipped && releaseResult.reason !== 'TARGET_NOT_FOUND') {
          if (releaseResult.reason === 'RECORD_CONFLICT') {
            toast.warning('คืนช่างจากงานเป้าหมายไม่สำเร็จ', 'งานเป้าหมายถูกแก้ไขโดยผู้ใช้อื่น กรุณาตรวจสอบและคืนช่างด้วยตนเอง')
          } else {
            toast.warning('บันทึกงานเป้าหมายไม่สำเร็จ', 'กรุณาตรวจสอบการเชื่อมต่อแล้วลองใหม่')
          }
        } else if (releasedForThisStop) {
          const compensated = await compensateTargetAndRestoreLocks()
          if (!compensated) {
            warnCompensationFailure({ toast, pulledList })
          }
        }
        // The row was deleted after the target release: the compensation above
        // put released technicians back on the target, and saving the snapshot
        // would recreate the deleted row.
        if (freshRead.missing) {
          toast.warning('ใบสั่งงานถูกลบไปแล้ว', 'รายการนี้ถูกลบโดยผู้ใช้อื่น จึงไม่สามารถบันทึกได้ กรุณารีเฟรชข้อมูล')
          setInterruptionJob(null)
          return
        }
        throw createWorkOrderConflictError()
      }
      const freshBuilt = buildStoppedSourceJob({
        sourceJob: freshRead.job,
        logId,
        returnTechsToJob,
        releaseSkipped: releaseResult.skipped,
        nowIso,
      })
      // Re-validate the entry on the fresh row: if the concurrent winner
      // already stopped or deleted the named entry (or, on the legacy path,
      // left a *different* single active entry), it already settled the
      // source-side accounting — report it and abort without a source save.
      // Our own successful target release, though, still has to be compensated
      // first or the pulled technicians end up on neither record.
      if (!isSameStoppedEntry(matchedLog, freshBuilt.stoppedEntry, logId)) {
        // Same partial-release rule as above: only a definitely-missing repair
        // target (`TARGET_NOT_FOUND`) leaves the WO leg safe to compensate.
        if (releaseResult.skipped && releaseResult.reason !== 'TARGET_NOT_FOUND') {
          // A partially released target (one leg released, another skipped) must
          // NOT be compensated: re-adding the pulled techs to the released WO
          // snapshot while the un-released leg still holds them would
          // double-assign them onto two records. Warn with the reason instead of
          // hiding the failed release behind the info-only "already stopped" toast.
          if (releaseResult.reason === 'RECORD_CONFLICT') {
            toast.warning('คืนช่างจากงานเป้าหมายไม่สำเร็จ', 'งานเป้าหมายถูกแก้ไขโดยผู้ใช้อื่น กรุณาตรวจสอบและคืนช่างด้วยตนเอง')
          } else {
            toast.warning('บันทึกงานเป้าหมายไม่สำเร็จ', 'กรุณาตรวจสอบการเชื่อมต่อแล้วลองใหม่')
          }
        } else if (releasedForThisStop) {
          // BUG-035 / BUG-056: when the fresh row shows the matched entry
          // already stopped or deleted, the concurrent winner settled the
          // accounting regardless of where the winner put the pulled techs
          // (source, pool, transfer). Compensating the pre-release target
          // snapshot would re-add them there. Compensate only when the fresh
          // row still resolves an active entry (legacy different-entry path).
          const freshEntryStillActive = Boolean(freshBuilt.stoppedEntry)
          if (freshEntryStillActive) {
            const compensated = await compensateTargetAndRestoreLocks()
            if (!compensated) {
              warnCompensationFailure({ toast, pulledList })
            }
          }
        }
        return toast.info('งานแทรกนี้ถูกหยุดหรือถูกลบไปแล้ว', 'ไม่ต้องบันทึกซ้ำ')
      }
      // Re-check/claim the source lease again before the retried source restore
      // save (the first claimed lease was released when the source save failed).
      const freshReturnedTechs = parseAssignedTechList(
        freshBuilt.stoppedEntry?.pulled_techs || freshBuilt.stoppedEntry?.technicians || []
      )
      if (
        returnTechsToJob &&
        !releaseResult.skipped &&
        freshReturnedTechs.length > 0 &&
        canonicalizeTimelineStatus(freshBuilt.updatedJob.Status || freshBuilt.updatedJob.status) === 'IN_PROGRESS'
      ) {
        sourceLockHolder = resolveWorkOrderLockHolder(
          freshRead.job || sourceJob || interruptionJob,
          'WORK_ORDER'
        )
        sourceLockTechs = freshReturnedTechs
        if (sourceLockHolder?.holderId) {
          const retryClaim = await claimWorkOrderTechLocks({
            holder: sourceLockHolder,
            techs: sourceLockTechs,
            toast,
          })
          if (!retryClaim.ok) {
            const compensated = canCompensateFailedSourceSave
              ? await compensateAfterFailedSourceSave()
              : false
            if (!compensated) await reclaimInterruptionLockOnAbort?.()
            return
          }
          sourceLockLeaseId = retryClaim.leaseId || null
        }
      }
      try {
        savedSource = await saveJob(freshBuilt.updatedJob, { expectedUpdatedAt: freshRead.liveVersion })
        sourceSaveSucceeded = true
        updatedJob = freshBuilt.updatedJob
      } catch (retryErr) {
        await releaseSourceLease()
        if (retryErr?.code !== 'RECORD_CONFLICT') {
          // A plain failure on the retried source save still leaves the target
          // released; compensate before surfacing the error (BUG-003).
          if (canCompensateFailedSourceSave) {
            await compensateAfterFailedSourceSave()
          }
          throw retryErr
        }
        // Still conflicting: compensate the already-released target by putting
        // the pulled technicians back, then abort with the Thai conflict message.
        // A partially released target (skipped) must not be compensated — the
        // un-released leg still holds the techs, so re-adding them to the
        // released WO snapshot would double-assign them. A definitely-missing
        // repair target (`TARGET_NOT_FOUND`) is the exception.
        if (releasedForThisStop && (!releaseResult.skipped || releaseResult.reason === 'TARGET_NOT_FOUND')) {
          const compensated = await compensateTargetAndRestoreLocks()
          if (!compensated) {
            warnCompensationFailure({ toast, pulledList })
          }
        }
        throw createWorkOrderConflictError()
      }
    }
    if (sourceSaveSucceeded) {
      const commitResult = await commitSourceLease(updatedJob)
      if (!commitResult.ok) {
        if (commitResult.unavailable) {
          // Keep the saved source state and pending lease (protects until TTL);
          // commit helper already warned; never report success or release.
          setInterruptionJob(updatedJob)
          return
        }
        // leaseLost: restore the source row, put the pulled techs back on the
        // compensated target legs (+ reclaim their locks), and reclaim any
        // released interruption lock because the source log remains active.
        sourceSaveSucceeded = false
        let sourceRolledBack = false
        try {
          await saveJob(sourceJob, { expectedUpdatedAt: savedSource?.updated_at })
          sourceRolledBack = true
          setInterruptionJob(sourceJob)
        } catch (rollbackErr) {
          console.warn('[stopInterruption] Rollback source after lease loss failed:', rollbackErr)
          const techNotice = pulledList.length > 0 ? pulledList.join(', ') : 'ช่าง'
          toast.warning(
            'คืนสถานะใบสั่งงานไม่สำเร็จ',
            `ไม่สามารถคืนสถานะงานต้นทางหลังยืนยันการจองช่างไม่สำเร็จได้ (${techNotice}) ระบบไม่คืนช่างซ้ำเข้างานเป้าหมาย กรุณาตรวจสอบและแก้ไขด้วยตนเอง`
          )
        }
        if (sourceRolledBack) {
          if (canCompensateFailedSourceSave) {
            const compensated = await compensateTargetAndRestoreLocks()
            if (!compensated) {
              warnCompensationFailure({ toast, pulledList })
            }
          }
          await reclaimInterruptionLockOnAbort?.()
        }
        return
      }
    }
    sourceSaved = sourceSaveSucceeded
    setInterruptionJob(updatedJob)

    if (releaseResult.skipped) {
      if (releaseResult.reason === 'RECORD_CONFLICT') {
        toast.warning('คืนช่างจากงานเป้าหมายไม่สำเร็จ', 'งานเป้าหมายถูกแก้ไขโดยผู้ใช้อื่น กรุณาตรวจสอบและคืนช่างด้วยตนเอง')
      } else {
        toast.warning('บันทึกงานเป้าหมายไม่สำเร็จ', 'กรุณาตรวจสอบการเชื่อมต่อแล้วลองใหม่')
      }
    }

    syncWorkOrderToRepairRequest(updatedJob, {
      repairRequests,
      repairsLoaded,
      repairRequestApi,
      onRepairChanged,
    }).catch((err) => {
      console.warn('[stopInterruption] Reverse sync warning:', err)
    })
    // A skipped target release did not move the pulled technicians: claiming a
    // successful stop (back to the main clock) would imply they were handled.
    // The warning above is the only outcome, so no success toast fires.
    if (!releaseResult.skipped && !lockReclaimFailed) {
      const techNotice = pulledList.length > 0 ? ` (ช่าง ${pulledList.join(', ')})` : ''
      const minsText = stoppedEntry?.duration_minutes !== undefined ? ` รวม ${stoppedEntry.duration_minutes} นาที` : ''
      const actionNotice = returnTechsToJob ? 'ช่างกลับมาทำงานต่อเรียบร้อย' : 'ส่งช่างคืนส่วนกลางเรียบร้อย'
      toast.success(actionNotice, `กลับสู่เวลาทำงานหลัก${techNotice}${minsText}`)
    }
  } catch (err) {
    if (!sourceSaved) {
      const handledDeleted = await handleDeletedWorkOrderWriteError({
        err,
        job: sourceJob || interruptionJob,
        workOrderApi,
        toast,
        onDeleted: () => setInterruptionJob(null),
      })
      if (handledDeleted) return
      await reclaimInterruptionLockOnAbort?.()
    }
    if (sourceSaved) {
      // Roll the source back through the version our own save produced, so an
      // edit made after it cannot be clobbered by this compensation.
      await saveJob(sourceJob, { expectedUpdatedAt: savedSource?.updated_at }).catch(() => {})
      setInterruptionJob(sourceJob)
    }
    toast.error('บันทึกจบงานแทรกไม่สำเร็จ', err?.message || String(err || ''))
  } finally {
    inFlightInterruptionOps.delete(lockKey)
  }
}

// Was `const handleAddManualInterruption = async () => {...}`.
export async function addManualInterruption({
  interruptionJob,
  canEdit = true,
  interruptionTaskName,
  interruptionManualMins,
  interruptionManualNotes,
  selectedTechs = [],
  noTechRemaining = false,
  saveJob,
  setInterruptionJob,
  setInterruptionTaskName,
  setInterruptionManualMins,
  setInterruptionManualNotes,
  setShowManualAdd,
  toast,
  user,
  workOrderApi = null,
}) {
  if (!interruptionJob || !canEdit) return
  // BUG-008: a finished row must never accept a back-dated interruption (the
  // row/card action is hidden too; this is the defense-in-depth guard).
  if (isFinishedStatusValue(interruptionJob.Status || interruptionJob.status)) {
    return toast.warning('ไม่สามารถบันทึกงานแทรกย้อนหลังได้', 'ใบสั่งงานนี้จบงานหรือถูกยกเลิกแล้ว')
  }
  const lockKey = getInterruptionLockKey(interruptionJob)
  if (inFlightInterruptionOps.has(lockKey)) return
  const name = interruptionTaskName.trim()
  const mins = parseInt(interruptionManualMins, 10)
  if (!name) return toast.warning('กรุณาระบุชื่องานแทรก', 'เช่น ไปขึ้นด้าย เครื่อง 12334')
  if (!mins || mins <= 0) return toast.warning('กรุณาระบุจำนวนนาทีที่สูญเสียไป', 'เช่น 30 นาที')
  // BUG-017: lost minutes can never exceed the job's elapsed time. Clamp is
  // skipped only when the row has no usable start value (legacy rows).
  const startValue = resolveWorkOrderStartValue(interruptionJob)
  const startMs = startValue ? new Date(startValue).getTime() : NaN
  if (Number.isFinite(startMs)) {
    const elapsedMinutes = Math.max(0, Math.floor((Date.now() - startMs) / 60000))
    if (mins > elapsedMinutes) {
      return toast.warning(
        'จำนวนนาทีมากกว่าเวลาทำงานของใบสั่งงาน',
        `ระบุได้ไม่เกิน ${elapsedMinutes} นาที (เวลาทำงานจริงของใบสั่งงานนี้)`
      )
    }
  }
  inFlightInterruptionOps.add(lockKey)

  const duration_hours = Math.round((mins / 60) * 100) / 100
  const now = new Date()
  const start = new Date(now.getTime() - mins * 60000)
  const techList = parseAssignedTechList(selectedTechs)

  const newEntry = {
    id: createClientEntryId('INT'),
    task_name: name,
    technicians: techList,
    pulled_techs: techList,
    no_tech_remaining: Boolean(noTechRemaining),
    start_time: start.toISOString(),
    end_time: now.toISOString(),
    resumed_at: now.toISOString(),
    duration_minutes: mins,
    duration_hours,
    notes: interruptionManualNotes ? interruptionManualNotes.trim() : '',
    is_active: false,
    created_by: user?.full_name || user?.username || 'ช่างประจำกะ',
  }

  try {
    // Build the entry on the live row (same contract as start/stop/delete) so
    // an interruption appended from another device while this modal was open
    // is merged instead of silently dropped by the stale render snapshot.
    // liveVersion stays undefined unless a live row was actually read, so a
    // missing API or failed read keeps the old absolute single-save path.
    let result = await readLiveSourceJobResult({ job: interruptionJob, workOrderApi })
    // The row was deleted by another device: a snapshot save would recreate it.
    if (result.missing) {
      toast.warning('ใบสั่งงานถูกลบไปแล้ว', 'รายการนี้ถูกลบโดยผู้ใช้อื่น จึงไม่สามารถบันทึกได้ กรุณารีเฟรชข้อมูล')
      setInterruptionJob(null)
      return
    }
    // BUG-045: another device may have completed/cancelled the row after the
    // modal snapshot was taken; re-check the fresh live row before writing.
    if (isFinishedStatusValue(result.job?.Status || result.job?.status)) {
      return toast.warning('ไม่สามารถบันทึกงานแทรกย้อนหลังได้', 'ใบสั่งงานนี้จบงานหรือถูกยกเลิกแล้ว')
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      const currentLogs = getJobInterruptions(result.job)
      const updatedLogs = [...currentLogs, newEntry]
      const updatedJob = { ...result.job, Interruption_Logs: updatedLogs }

      try {
        await saveJob(updatedJob, { expectedUpdatedAt: result.liveVersion })
      } catch (err) {
        if (err?.code !== 'RECORD_CONFLICT') throw err
        if (attempt > 0) {
          const handledDeleted = await handleDeletedWorkOrderWriteError({
            err,
            job: result.job,
            workOrderApi,
            toast,
            onDeleted: () => setInterruptionJob(null),
          })
          if (handledDeleted) return
          toast.warning('งานนี้ถูกแก้ไขโดยผู้ใช้อื่น', 'กรุณาตรวจสอบข้อมูลล่าสุดแล้วลองใหม่')
          return
        }
        // Another device won the race: re-read and merge once more.
        result = await readLiveSourceJobResult({ job: interruptionJob, workOrderApi })
        if (result.missing) {
          // The row was deleted while retrying: nothing left to update.
          toast.warning('ใบสั่งงานถูกลบไปแล้ว', 'รายการนี้ถูกลบโดยผู้ใช้อื่น จึงไม่สามารถบันทึกได้ กรุณารีเฟรชข้อมูล')
          setInterruptionJob(null)
          return
        }
        // BUG-045: the conflict re-read may reveal a completed/cancelled row.
        if (isFinishedStatusValue(result.job?.Status || result.job?.status)) {
          return toast.warning('ไม่สามารถบันทึกงานแทรกย้อนหลังได้', 'ใบสั่งงานนี้จบงานหรือถูกยกเลิกแล้ว')
        }
        if (!result.liveVersion) {
          // The re-read failed (or the row carries no version): retrying would
          // fall back to the snapshot absolute save and silently erase the
          // concurrent winner. Stop instead of clobbering.
          toast.warning('งานนี้ถูกแก้ไขโดยผู้ใช้อื่น', 'กรุณาตรวจสอบข้อมูลล่าสุดแล้วลองใหม่')
          return
        }
        continue
      }

      setInterruptionJob(updatedJob)
      setInterruptionTaskName('')
      setInterruptionManualMins('')
      setInterruptionManualNotes('')
      setShowManualAdd(false)
      toast.success('เพิ่มบันทึกงานแทรกย้อนหลังสำเร็จ', `${name} (${mins} นาที)`)
      break
    }
  } catch (err) {
    const handledDeleted = await handleDeletedWorkOrderWriteError({
      err,
      job: interruptionJob,
      workOrderApi,
      toast,
      onDeleted: () => setInterruptionJob(null),
    })
    if (handledDeleted) return
    toast.error('บันทึกงานแทรกไม่สำเร็จ', err?.message || String(err || ''))
  } finally {
    inFlightInterruptionOps.delete(lockKey)
  }
}

// Was `const handleDeleteInterruption = async (logId) => {...}`.
export async function deleteInterruption({
  interruptionJob,
  canDelete = true,
  logId,
  allJobs = [],
  saveJob,
  setInterruptionJob,
  toast,
  repairRequests = [],
  repairsLoaded = null,
  repairRequestApi = null,
  onRepairChanged = null,
  workOrderApi = null,
}) {
  if (!interruptionJob || !canDelete) return
  if (logId === undefined || logId === null || logId === '') return
  const matchesEntry = (log, idx) => {
    if (!log) return false
    if (String(logId).startsWith('idx:')) return `idx:${idx}` === String(logId)
    return (
      (log.id !== undefined && log.id !== null && String(log.id) === String(logId)) ||
      (log.timestamp !== undefined && log.timestamp !== null && String(log.timestamp) === String(logId))
    )
  }
  const lockKey = getInterruptionLockKey(interruptionJob)
  if (inFlightInterruptionOps.has(lockKey)) return
  inFlightInterruptionOps.add(lockKey)

  try {
    // liveVersion stays undefined unless a live row was actually read, so a
    // missing API or failed read keeps the old absolute-save path.
    const { job: sourceJob, liveVersion, missing: sourceMissing } = await readLiveSourceJobResult({ job: interruptionJob, workOrderApi })
    // The row was deleted by another device: deleting an entry from the
    // snapshot would recreate it.
    if (sourceMissing) {
      toast.warning('ใบสั่งงานถูกลบไปแล้ว', 'รายการนี้ถูกลบโดยผู้ใช้อื่น จึงไม่สามารถบันทึกได้ กรุณารีเฟรชข้อมูล')
      setInterruptionJob(null)
      return
    }
    const currentLogs = getJobInterruptions(sourceJob)
    const logToDelete = currentLogs.find((log, idx) => matchesEntry(log, idx)) || null
    if (!logToDelete) return
    const updatedLogs = currentLogs.filter((log, idx) => !matchesEntry(log, idx))
    const logIsOpen = !isStoppedInterruptionLog(logToDelete)
    const pulledList = parseAssignedTechList(logToDelete.pulled_techs || logToDelete.technicians || [])
    const returnTechsToJob = !isReturnedToPoolLog(logToDelete)
    const nowIso = new Date().toISOString()
    const restoreTechs = pulledList
    let releasedTargetLocks = []
    let targetReleaseSkipped = false
    let sourceLockHolder = null
    let sourceLockTechs = []
    let sourceLockLeaseId = null
    let interruptionLockHolder = null
    let reclaimInterruptionLockOnAbort = null
    let releaseResult = {
      released: false,
      skipped: false,
      targetMissing: false,
      reason: null,
      targetReleasedVersion: undefined,
      targetSnapshot: null,
      targetRepairSnapshot: null,
      targetRepairReleasedVersion: undefined,
      releasedTargetLocks: [],
    }

    // BUG-081 v2: same order as stopInterruption — release the target row and
    // its terminal target locks FIRST, then release the interruption lock,
    // then claim source locks before the source restore delete/save.
    if (logIsOpen) {
      releaseResult = await releaseInterruptionTargets({
        stoppedEntry: logToDelete,
        pulledList,
        nowIso,
        allJobs,
        saveJob,
        repairRequests,
        repairsLoaded,
        repairRequestApi,
        onRepairChanged,
        workOrderApi,
      })
      releasedTargetLocks = releaseResult.releasedTargetLocks || []
      if (releaseResult?.skipped) {
        targetReleaseSkipped = true
        if (releaseResult.reason === 'RECORD_CONFLICT') {
          toast.warning('คืนช่างจากงานเป้าหมายไม่สำเร็จ', 'งานเป้าหมายถูกแก้ไขโดยผู้ใช้อื่น กรุณาตรวจสอบและคืนช่างด้วยตนเอง')
        } else {
          toast.warning('บันทึกงานเป้าหมายไม่สำเร็จ', 'กรุณาตรวจสอบการเชื่อมต่อแล้วลองใหม่')
        }
      }
      const isNoTargetLog = !logToDelete.target_job_id && !logToDelete.target_req_id
      if (pulledList.length > 0 && (!releaseResult.skipped || isNoTargetLog)) {
        const logLockHolder = resolveInterruptionLogLockHolder(logToDelete, sourceJob)
        if (logLockHolder?.holderId) {
          await releaseWorkOrderTechLocks({ holder: logLockHolder, techs: pulledList })
          if (isNoTargetLog) {
            interruptionLockHolder = logLockHolder
            reclaimInterruptionLockOnAbort = async () => {
              await reclaimSourceTechLocks({
                sources: [{ holder: interruptionLockHolder, techs: pulledList }],
                toast,
              })
            }
          }
        }
      }
    }

    // BUG-081 v2: restore the source technicians with stop semantics when the
    // log has not been returned to the pool and the target release was not
    // skipped (a skipped target still holds the techs).
    let updatedJob = { ...sourceJob, Interruption_Logs: updatedLogs }
    let sourceRestored = false
    if (
      logIsOpen &&
      returnTechsToJob &&
      !targetReleaseSkipped &&
      !isFinishedStatusValue(sourceJob.Status || sourceJob.status) &&
      restoreTechs.length > 0
    ) {
      const currentTechs = parseJobTechnicians(sourceJob)
      const restoredTechs = restoreTechnicians(currentTechs, restoreTechs)
      const nextStatus = resolveAutoWaitingStatus({
        currentStatus: sourceJob.Status || sourceJob.status || 'IN_PROGRESS',
        technicians: restoredTechs,
      })
      const nextHistory = appendStatusHistoryEntry(parseStatusHistory(sourceJob), nextStatus, {
        nowIso,
        techNames: restoredTechs,
      })
      updatedJob = {
        ...updatedJob,
        Status: nextStatus,
        StatusHistory: nextHistory,
        Technicians: restoredTechs.join(', '),
        ...(sourceJob.Tech !== undefined ? { Tech: restoredTechs.join(', ') } : {}),
      }
      sourceRestored = true
    }

    const releasedForThisDelete =
      releaseResult.released &&
      (releaseResult.targetReleasedVersion !== undefined ||
        releaseResult.targetRepairReleasedVersion !== undefined ||
        Boolean(releaseResult.targetRepairSnapshot))
    const canCompensateFailedDelete =
      releasedForThisDelete &&
      (!releaseResult.skipped || releaseResult.reason === 'TARGET_NOT_FOUND')
    const compensateDeleteTargetAndLocks = async () => {
      const compensation = await compensateTargetRelease({
        targetSnapshot: releaseResult.targetSnapshot,
        targetReleasedVersion: releaseResult.targetReleasedVersion,
        targetRepairSnapshot: releaseResult.targetRepairSnapshot,
        targetRepairReleasedVersion: releaseResult.targetRepairReleasedVersion,
        saveJob,
      })
      const lockSources = releasedTargetLocks
        .filter((lock) =>
          lock.holderType === 'WORK_ORDER'
            ? compensation.woCompensated
            : (lock.holderType === 'REPAIR' ? compensation.repairCompensated : false)
        )
        .map((lock) => ({ holder: lock.holder, techs: lock.techs }))
      if (lockSources.length > 0) {
        await reclaimSourceTechLocks({
          sources: lockSources,
          toast,
          warningTitle: 'คืนช่างกลับงานเป้าหมายไม่สำเร็จ',
        })
      }
      return compensation.allCompensated
    }
    const compensateDeleteAfterFailure = async () => {
      if (!canCompensateFailedDelete) return false
      const compensated = await compensateDeleteTargetAndLocks()
      if (!compensated) {
        warnCompensationFailure({ toast, pulledList })
      }
      return compensated
    }

    if (
      sourceRestored &&
      restoreTechs.length > 0 &&
      canonicalizeTimelineStatus(updatedJob.Status || updatedJob.status) === 'IN_PROGRESS'
    ) {
      sourceLockHolder = resolveWorkOrderLockHolder(sourceJob, 'WORK_ORDER')
      sourceLockTechs = restoreTechs
      if (sourceLockHolder?.holderId) {
        const claim = await claimWorkOrderTechLocks({
          holder: sourceLockHolder,
          techs: sourceLockTechs,
          toast,
        })
        if (!claim.ok) {
          const compensated = await compensateDeleteAfterFailure()
          if (!compensated) await reclaimInterruptionLockOnAbort?.()
          return
        }
        sourceLockLeaseId = claim.leaseId || null
      }
    }
    const releaseDeleteSourceLease = async () => {
      if (!sourceLockLeaseId) return
      const leaseId = sourceLockLeaseId
      sourceLockLeaseId = null
      if (sourceLockHolder?.holderId) {
        await releaseWorkOrderTechLocks({ holder: sourceLockHolder, techs: sourceLockTechs, leaseId })
      }
    }

    // CAS the source write against the version just read: a deletion is a
    // deliberate one-shot action, so on a conflict abort without retrying —
    // a blind retry would erase the concurrent winner's edit. The user
    // re-runs the delete on the freshly reloaded row (the catch below shows
    // the Thai conflict message).
    const evaluateDeleteCompensationSafety = async () => {
      try {
        const freshRead = await readLiveSourceJobResult({ job: interruptionJob, workOrderApi })
        if (freshRead.missing || !freshRead.job) return { skip: true, reason: 'SOURCE_DELETED' }
        const freshJob = freshRead.job
        const freshLogs = getJobInterruptions(freshJob)
        const sameOpenEntry = freshLogs.some((log) => isSameOpenInterruptionLog(logToDelete, log))
        if (!sameOpenEntry) return { skip: true, reason: 'ENTRY_NO_LONGER_ACTIVE', freshRead }
        if (freshSourceAlreadyHasPulledTechs(freshJob, pulledList)) {
          return { skip: true, reason: 'SOURCE_ALREADY_HAS_TECHS', freshRead }
        }
        return { skip: false, freshRead }
      } catch (readErr) {
        console.warn('[deleteInterruption] Source re-read after failure failed:', readErr)
        return { skip: false }
      }
    }
    let savedDeleteSource = null
    try {
      savedDeleteSource = await saveJob(updatedJob, { expectedUpdatedAt: liveVersion })
    } catch (err) {
      await releaseDeleteSourceLease()
      if (canCompensateFailedDelete) {
        const safety = await evaluateDeleteCompensationSafety()
        if (safety.skip) {
          if (safety.reason === 'SOURCE_DELETED') {
            // The source row is gone while the target release already landed:
            // put the pulled technicians back on the target (row + lock) so
            // they are not stranded on neither record.
            await compensateDeleteAfterFailure()
            toast.warning('ใบสั่งงานถูกลบไปแล้ว', 'รายการนี้ถูกลบโดยผู้ใช้อื่น จึงไม่สามารถบันทึกได้ กรุณารีเฟรชข้อมูล')
            setInterruptionJob(null)
            return
          }
          if (safety.reason === 'ENTRY_NO_LONGER_ACTIVE') {
            toast.info('งานแทรกนี้ถูกหยุดหรือถูกลบไปแล้ว', 'ไม่ต้องบันทึกซ้ำ')
            return
          }
          // SOURCE_ALREADY_HAS_TECHS: another writer already restored the
          // source; skip target compensation to avoid double assignment, but
          // the active log still needs its interruption lock back (no-target).
          await reclaimInterruptionLockOnAbort?.()
          toast.warning(
            'ไม่คืนช่างกลับงานเป้าหมาย',
            'งานต้นทางมีช่างที่ถูกดึงไปอยู่แล้ว ระบบจึงไม่คืนช่างซ้ำ กรุณาตรวจสอบด้วยตนเอง'
          )
          return
        }
      }
      await compensateDeleteAfterFailure()
      await reclaimInterruptionLockOnAbort?.()
      if (err?.code === 'RECORD_CONFLICT') throw createWorkOrderConflictError()
      throw err
    }
    if (sourceLockLeaseId && sourceLockHolder?.holderId) {
      const leaseId = sourceLockLeaseId
      sourceLockLeaseId = null
      const commitHolder = mergeLockHolderWithRecord(sourceLockHolder, updatedJob, 'WORK_ORDER')
      const commit = await commitWorkOrderTechLocks({
        holder: commitHolder,
        techs: sourceLockTechs,
        leaseId,
        toast,
      })
      if (!commit.ok) {
        if (commit.leaseLost) {
          await releaseWorkOrderTechLocks({ holder: commitHolder, techs: sourceLockTechs, leaseId })
          let sourceRolledBack = false
          try {
            await saveJob(sourceJob, { expectedUpdatedAt: savedDeleteSource?.updated_at })
            sourceRolledBack = true
            setInterruptionJob(sourceJob)
          } catch (rollbackErr) {
            console.warn('[deleteInterruption] Rollback source after lease loss failed:', rollbackErr)
            const techNotice = pulledList.length > 0 ? pulledList.join(', ') : 'ช่าง'
            toast.warning(
              'คืนสถานะใบสั่งงานไม่สำเร็จ',
              `ไม่สามารถคืนสถานะงานต้นทางหลังยืนยันการจองช่างไม่สำเร็จได้ (${techNotice}) ระบบไม่คืนช่างซ้ำเข้างานเป้าหมาย กรุณาตรวจสอบและแก้ไขด้วยตนเอง`
            )
          }
          if (sourceRolledBack) {
            await compensateDeleteAfterFailure()
            await reclaimInterruptionLockOnAbort?.()
          }
          return
        }
        // Unavailable: keep the saved state and pending lease (protects until
        // TTL); commit helper already warned; no success, rollback or release.
        setInterruptionJob(updatedJob)
        return
      }
    }
    setInterruptionJob(updatedJob)
    syncWorkOrderToRepairRequest(updatedJob, {
      repairRequests,
      repairsLoaded,
      repairRequestApi,
      onRepairChanged,
    }).catch((err) => {
      console.warn('[deleteInterruption] Reverse sync warning:', err)
    })
    // When the target release was skipped (or did not run because the log was
    // already stopped), do not claim the technicians were returned in the toast.
    const techNotice = logIsOpen && !targetReleaseSkipped && pulledList.length
      ? ` (คืนช่าง ${pulledList.join(', ')} สู่ส่วนกลาง)`
      : ''
    toast.success('ลบรายการงานแทรกแล้ว', `เปลี่ยนแผน/ยกเลิกงานแทรก${techNotice}`)
  } catch (err) {
    const handledDeleted = await handleDeletedWorkOrderWriteError({
      err,
      job: interruptionJob,
      workOrderApi,
      toast,
      onDeleted: () => setInterruptionJob(null),
    })
    if (handledDeleted) return
    toast.error('ลบไม่สำเร็จ', err?.message || String(err || ''))
  } finally {
    inFlightInterruptionOps.delete(lockKey)
  }
}
