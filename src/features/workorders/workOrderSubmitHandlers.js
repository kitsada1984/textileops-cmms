import { format } from 'date-fns'
import { getWorkOrderStatusMeta, hasAssignedTechnicians, parseAssignedTechList, resolveAutoWaitingStatus } from './workOrderNormalize.js'
import {
  computeCompleteDuration,
  getJobInterruptions,
  closeActiveInterruptionsAt,
  normalizeEndTimeString,
  resolveWorkOrderStartValue,
  isReopenTransition,
  isStoppedInterruptionLog,
  REOPEN_CLEAR_FIELDS,
} from './workOrderInterruptions.js'
import { readLiveSourceJobResult, handleDeletedWorkOrderWriteError } from './workOrderLiveSource.js'
import { shouldRejectEndBeforeStart, WORK_ORDER_END_START_TOLERANCE_MS } from '../../utils/safeDate.js'
import { generateJobId } from '../../api/entities'
import { syncPMWorkOrderToMonthlySchedule } from '../../components/pm/PMMonthlyScheduleView'
import { syncWorkOrderToRepairRequest, appendStatusHistoryEntry, parseStatusHistory, isWorkOrderLinkedToRepair } from '../../modules/repair'
import { canonicalizeTimelineStatus } from '../../modules/repair/statusHistory'
import { notifyLineWorkOrderAssigned } from '../../utils/line'
import { canUserCompleteJob, getCompletionPermissionNotice } from './workOrderPermissions.js'
import { buildTechnicianAvailabilityMap, resolveTechnicianAvailabilityWarning } from './workOrderTechAvailability.js'
import {
  claimWorkOrderTechLocks,
  commitWorkOrderTechLocks,
  finalizePostSaveTechLocks,
  reclaimSourceTechLocks,
  releaseWorkOrderTechLocks,
  resolveWorkOrderLockHolder,
} from './workOrderTechLock.js'

// Stateful submit handlers moved verbatim out of the WorkOrders component.
// Every free variable of the original closure is an explicit deps field;
// bodies run at call time exactly as before.

// A concurrent create can mint the same client-derived Job ID; D1 reports
// `UNIQUE constraint failed: workorders.WO_ID` and Postgres `duplicate key`.
function isDuplicateWorkOrderIdError(err) {
  const message = String(err?.message || err || '')
  if (/UNIQUE constraint failed:\s*workorders\.WO_ID/i.test(message)) return true
  // Postgres names the index (e.g. workorders_WO_ID_key); an unrelated unique
  // violation must not trigger a create retry.
  return /duplicate key/i.test(message) && /workorders[._]?\.?"?WO_ID/i.test(message)
}

// Link a newly created work order to the interruption log that spawned it.
// The live source row is re-read first so only `Interruption_Logs` is patched
// and concurrent status/technician edits are never overwritten; the save is
// CAS-guarded with the live row's version so a concurrent write made between
// the read and the save aborts with a conflict instead of being replaced.
// Returns `{ ok }` so the caller can roll back the just-created work order when
// the link did not land (approved G4 / BUG-013).
async function linkInterruptionTargetJob({
  pendingInterruptionLink,
  targetJobId,
  allJobs = [],
  workOrderApi = null,
  saveJob,
}) {
  const sourceRef = pendingInterruptionLink?.pulledFromJobId
  const logId = pendingInterruptionLink?.interruptionLogId
  if (!sourceRef || !logId) return { ok: true }

  const snapshot = (Array.isArray(allJobs) ? allJobs : []).find(
    (j) =>
      String(j?.id ?? '') === String(sourceRef) ||
      String(j?.Job_ID ?? '') === String(sourceRef) ||
      String(j?.['Job ID'] ?? '') === String(sourceRef) ||
      String(j?.WO_ID ?? '') === String(sourceRef)
  ) || null

  const liveRead = await readLiveSourceJobResult({
    job: snapshot || { id: sourceRef },
    workOrderApi,
  })
  if (liveRead.missing) {
    // BUG-037: the source row was deleted while the create modal was open. A
    // bare get() swallowed PGRST116 and fell back to the stale snapshot, whose
    // CAS then failed and triggered the G4 delete of the just-created WO.
    // Treat a missing source as a no-op link: keep the create and clear the
    // pending link.
    console.warn('[startJob] Interruption source row deleted; skipping the link:', sourceRef)
    return { ok: true, skipped: true }
  }
  const sourceJob = liveRead.job
  if (!sourceJob) {
    // The source row vanished (or was never visible to this client). This is
    // not a failed link write: the interruption no longer exists, so deleting
    // the freshly created WO would only create/delete a row on every submit.
    // Skip the link, let the caller clear it, and keep the create successful.
    console.warn('[startJob] Interruption source row not found; skipping the link:', sourceRef)
    return { ok: true, skipped: true }
  }

  const sourceLogs = getJobInterruptions(sourceJob)
  const sourceLog = sourceLogs.find((entry) => entry && entry.id === logId) || null
  if (!sourceLog) {
    // BUG-041: when the source log was deleted while the create modal was open
    // and the source already restored its pulled technicians, keeping the
    // create unlinked would leave them on the new WO as well. That is a real
    // link failure (G4 rollback). A plain vanished log with no restored techs
    // stays the BUG-037 no-op so the create is not deleted on every submit.
    const snapshotLog = getJobInterruptions(snapshot).find((entry) => entry && entry.id === logId) || null
    const pulled = parseAssignedTechList(snapshotLog?.pulled_techs || snapshotLog?.technicians || [])
    const liveTechs = parseAssignedTechList(
      sourceJob.Technicians !== undefined ? sourceJob.Technicians : sourceJob.Tech
    )
    if (pulled.length > 0 && pulled.some((name) => liveTechs.includes(name))) {
      return { ok: false, error: new Error('งานแทรกนี้ถูกลบและคืนช่างเข้างานเดิมแล้ว ไม่สามารถเชื่อมโยงได้') }
    }
    console.warn('[startJob] Interruption log not found on the source; skipping the link:', logId)
    return { ok: true, skipped: true }
  }
  if (isStoppedInterruptionLog(sourceLog)) {
    // BUG-041: the source log was stopped while the create modal was open and
    // the technicians may already have been restored there. Linking now would
    // keep the pulled technicians on the new WO too, so treat it as a real
    // link failure (G4 rollback + warning).
    return { ok: false, error: new Error('งานแทรกนี้ถูกหยุดไปแล้ว ไม่สามารถเชื่อมโยงได้') }
  }
  if (sourceLog.target_job_id) {
    const existingTargetId = String(sourceLog.target_job_id)
    const targetSnapshot = (Array.isArray(allJobs) ? allJobs : []).find(
      (j) =>
        String(j?.id ?? '') === existingTargetId ||
        String(j?.Job_ID ?? '') === existingTargetId ||
        String(j?.['Job ID'] ?? '') === existingTargetId ||
        String(j?.WO_ID ?? '') === existingTargetId
    ) || null
    let targetIsOrphaned = false
    if (!targetSnapshot && workOrderApi && typeof workOrderApi.get === 'function') {
      const targetRead = await readLiveSourceJobResult({
        job: { id: existingTargetId },
        workOrderApi,
      }).catch(() => ({ missing: false, job: null }))
      if (targetRead?.missing) {
        targetIsOrphaned = true
      }
    }
    if (!targetIsOrphaned) {
      return { ok: false, error: new Error('งานแทรกนี้ถูกเชื่อมโยงไปแล้ว ไม่สามารถเชื่อมโยงซ้ำได้') }
    }
  }
  const linkedLogs = sourceLogs.map((entry) =>
    entry && entry.id === logId ? { ...entry, target_job_id: targetJobId } : entry
  )

  try {
    await saveJob(
      { ...sourceJob, Interruption_Logs: linkedLogs },
      { expectedUpdatedAt: sourceJob.updated_at },
    )
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err }
  }
}

async function unlinkInterruptionTargetJob({
  pendingInterruptionLink,
  targetJobId,
  allJobs = [],
  workOrderApi = null,
  saveJob,
}) {
  const sourceRef = pendingInterruptionLink?.pulledFromJobId
  const logId = pendingInterruptionLink?.interruptionLogId
  if (!sourceRef || !logId || !targetJobId || typeof saveJob !== 'function') return { ok: true }

  const snapshot = (Array.isArray(allJobs) ? allJobs : []).find(
    (j) =>
      String(j?.id ?? '') === String(sourceRef) ||
      String(j?.Job_ID ?? '') === String(sourceRef) ||
      String(j?.['Job ID'] ?? '') === String(sourceRef) ||
      String(j?.WO_ID ?? '') === String(sourceRef)
  ) || null

  const liveRead = await readLiveSourceJobResult({
    job: snapshot || { id: sourceRef },
    workOrderApi,
  })
  const sourceJob = liveRead.job
  if (liveRead.missing || !sourceJob) return { ok: true }

  const sourceLogs = getJobInterruptions(sourceJob)
  const sourceLog = sourceLogs.find((entry) => entry && entry.id === logId) || null
  if (!sourceLog || String(sourceLog.target_job_id || '') !== String(targetJobId)) {
    return { ok: true }
  }

  const unlinkedLogs = sourceLogs.map((entry) =>
    entry && entry.id === logId ? { ...entry, target_job_id: null } : entry
  )
  try {
    await saveJob(
      { ...sourceJob, Interruption_Logs: unlinkedLogs },
      { expectedUpdatedAt: sourceJob.updated_at },
    )
    return { ok: true }
  } catch (err) {
    console.warn('[startJob] Failed to roll back interruption target_job_id:', err)
    return { ok: false, error: err }
  }
}

// Resolves the targetless INTERRUPTION lock that must hand off to a new work
// order created from the interruption modal. The log's pulled technicians come
// from the current source snapshot when available, falling back to the
// technicians selected in the create modal for failure reclaim.
function resolvePendingInterruptionLockContext({
  pendingInterruptionLink,
  allJobs = [],
  fallbackTechs = [],
} = {}) {
  const logId = String(pendingInterruptionLink?.interruptionLogId || '').trim()
  if (!logId) return null
  const sourceRef = pendingInterruptionLink?.pulledFromJobId
  const sourceJob = (Array.isArray(allJobs) ? allJobs : []).find(
    (job) =>
      job &&
      [job.id, job._id, job.Job_ID, job.WO_ID, job['Job ID']].some(
        (value) => value !== undefined && value !== null && String(value) === String(sourceRef)
      )
  ) || null
  const sourceLog = getJobInterruptions(sourceJob).find(
    (entry) => entry && String(entry.id ?? '') === logId
  ) || null
  const pulledTechs = parseAssignedTechList(
    sourceLog?.pulled_techs || sourceLog?.technicians || ''
  )
  return {
    holder: resolveWorkOrderLockHolder(logId, 'INTERRUPTION'),
    techs: pulledTechs.length > 0 ? pulledTechs : parseAssignedTechList(fallbackTechs),
    sourceJob,
  }
}

const inFlightStartJobs = new Set()

// Was `const handleStartJob = async (e) => {...}`.
export async function startJob(deps = {}) {
  deps?.e?.preventDefault?.()
  const lockKey = deps?.saveJob || '__default__'
  if (inFlightStartJobs.has(lockKey)) return
  inFlightStartJobs.add(lockKey)
  try {
    await startJobUnlocked(deps)
  } finally {
    inFlightStartJobs.delete(lockKey)
  }
}

async function startJobUnlocked({
  e, submittingStart, mc, ki, selectedTechs, status, comment, design, rollNo, jobType, problemCause,
  allJobs, user, saveJob, setSubmittingStart, technicians, systemUsers, cylinders,
  setMc, setKi, setDesign, setRollNo, setJobType, setProblemCause, setSelectedTechs,
  setComment, setStatus, setCreateModalOpen, toast,
  isWaitingTech = false, setIsWaitingTech = null,
  pendingInterruptionLink = null, setPendingInterruptionLink = null,
  workOrderApi = null,
  removeJob = null,
  repairRequests = [], repairsLoaded = null, repairsError = null,
}) {
  e?.preventDefault()
  if (submittingStart) return
  if (!mc.trim()) { toast.error('กรุณาระบุรหัสเครื่อง (M/C)'); return }
  if (!ki.trim()) { toast.error('กรุณาระบุรหัสงาน (KI)'); return }

  // BUG-054: normalize the selected names before any validation, payload,
  // status history, or notification write (trailing-space duplicates).
  const assignedTechs = parseAssignedTechList(selectedTechs)
  const waitingTech = Boolean(isWaitingTech || status === 'WAITING_TECH')
  if (assignedTechs.length === 0 && !waitingTech) {
    toast.error('กรุณาเลือกช่างผู้ปฏิบัติงานอย่างน้อย 1 คน หรือติ๊ก "รอช่าง"')
    return
  }
  if (status === 'COMPLETED' && user && !canUserCompleteJob({ Technicians: assignedTechs.join(', ') }, user)) {
    toast.error('ไม่มีสิทธิ์จบงาน', getCompletionPermissionNotice({ Technicians: assignedTechs.join(', ') }, user))
    return
  }
  // BUG-024: the selection-time busy check goes stale while the form stays
  // open. Re-check the live map before creating; an unknown repair list blocks
  // too (BUG-012) instead of assuming every technician is free.
  if (assignedTechs.length > 0) {
    const availabilityWarning = resolveTechnicianAvailabilityWarning({
      techNames: assignedTechs,
      availability: buildTechnicianAvailabilityMap({ allJobs, repairRequests, currentJobId: null }),
      repairsLoaded,
      repairsError,
      ignoreBusyJobIds: resolveInterruptionBusyExemptIds({
        pulledFromJobId: pendingInterruptionLink?.pulledFromJobId,
        allJobs,
        repairRequests,
      }),
    })
    if (availabilityWarning) {
      toast.warning(availabilityWarning.title, availabilityWarning.message)
      return
    }
  }

  setSubmittingStart(true)
  // BUG-081 v2: server-side technician lease. The create claims the generated
  // Job ID before saving and commits against the persisted row afterwards.
  let techLockHolder = null
  let techLockTechs = []
  let techLockLeaseId = null
  let createdWorkOrderLockHolder = null
  let pendingInterruptionLock = null
  let pendingInterruptionLockReleased = false
  let preLinkedTargetJobId = null
  let preLinkedSourceSkipped = false
  const reclaimPendingInterruptionLock = async () => {
    if (preLinkedTargetJobId) {
      const targetToClear = preLinkedTargetJobId
      preLinkedTargetJobId = null
      await unlinkInterruptionTargetJob({
        pendingInterruptionLink,
        targetJobId: targetToClear,
        allJobs,
        workOrderApi,
        saveJob,
      })
    }
    if (!pendingInterruptionLockReleased) return
    pendingInterruptionLockReleased = false
    const lockContext = pendingInterruptionLock
    pendingInterruptionLock = null
    if (!lockContext?.holder?.holderId || lockContext.techs.length === 0) return
    const logId = String(pendingInterruptionLink?.interruptionLogId || '').trim()
    const sourceRef = pendingInterruptionLink?.pulledFromJobId
    let liveJob = lockContext.sourceJob || null
    if (typeof workOrderApi?.get === 'function' && sourceRef) {
      try {
        const fresh = await workOrderApi.get(sourceRef)
        if (fresh) liveJob = fresh
      } catch (err) {
        // Fail closed: keep the snapshot's active-log evidence and reclaim the
        // interruption lock rather than leaving the technicians unprotected.
        console.warn('[startJob] Interruption source read before lock reclaim failed:', err)
      }
    }
    if (!liveJob) return
    const sourceLog = getJobInterruptions(liveJob).find(
      (entry) => entry && String(entry.id ?? '') === logId
    ) || null
    if (
      !sourceLog ||
      isStoppedInterruptionLog(sourceLog) ||
      sourceLog.target_job_id ||
      sourceLog.target_req_id
    ) {
      return
    }
    await reclaimSourceTechLocks({
      sources: [{ holder: lockContext.holder, techs: lockContext.techs }],
      toast,
    })
  }
  try {
    const now = new Date()
    const startDate = format(now, 'yyyy-MM-dd')
    const startTime = format(now, 'HH:mm:ss')
    const startTimestamp = now.toISOString()
    let jobId = generateJobId(allJobs)

    const isComp = status === 'COMPLETED'
    const detailText = comment.trim() || 'เปิดใบสั่งงาน'
    const effectiveStatus = resolveAutoWaitingStatus({
      currentStatus: status,
      technicians: assignedTechs,
      wasExplicitWaiting: waitingTech && assignedTechs.length === 0,
    })
    // The server lease is authoritative across devices; claim the generated
    // Job ID before any row/PM/LINE write so a busy technician aborts the create.
    // Canonicalize the status so legacy/Thai active values (`กำลังทำ`) still lock
    // while PENDING/APPROVED do not (server parity).
    if (canonicalizeTimelineStatus(effectiveStatus) === 'IN_PROGRESS' && assignedTechs.length > 0) {
      if (pendingInterruptionLink?.pulledFromJobId && pendingInterruptionLink?.interruptionLogId) {
        // Creating a work order from a targetless interruption moves the pulled
        // technicians from the INTERRUPTION holder to the new WORK_ORDER holder.
        // Release the log's committed lock before claiming the new row; on any
        // abort/rollback the interruption lock is reclaimed best-effort.
        const lockContext = resolvePendingInterruptionLockContext({
          pendingInterruptionLink,
          allJobs,
          fallbackTechs: assignedTechs,
        })
        if (lockContext?.holder?.holderId) {
          let releaseResult = await releaseWorkOrderTechLocks({
            holder: lockContext.holder,
            techs: lockContext.techs.length > 0 ? lockContext.techs : null,
          })
          // On D1, lease-less release of an active targetless INTERRUPTION log
          // returns LEASE_REQUIRED (409). Link target_job_id first so the log is
          // no longer targetless, then retry the release once.
          if (
            !releaseResult?.ok &&
            String(releaseResult?.error || '').toUpperCase().includes('LEASE_REQUIRED')
          ) {
            const preLink = await linkInterruptionTargetJob({
              pendingInterruptionLink,
              targetJobId: jobId,
              allJobs,
              workOrderApi,
              saveJob,
            })
            if (!preLink?.ok) {
              const linkError = preLink?.error?.message || ''
              toast.error(
                'เชื่อมโยงงานแทรกไม่สำเร็จ',
                `ไม่สามารถเริ่มใบสั่งงาน ${jobId} ได้ กรุณาลองใหม่อีกครั้ง${linkError ? ` (${linkError})` : ''}`
              )
              return
            }
            preLinkedSourceSkipped = Boolean(preLink?.skipped)
            if (!preLinkedSourceSkipped) {
              preLinkedTargetJobId = jobId
            }
            releaseResult = await releaseWorkOrderTechLocks({
              holder: lockContext.holder,
              techs: lockContext.techs.length > 0 ? lockContext.techs : null,
            })
          }
          if (releaseResult?.ok && !releaseResult?.skipped) {
            pendingInterruptionLock = lockContext
            pendingInterruptionLockReleased = true
          }
        }
      }
      const holder = resolveWorkOrderLockHolder(jobId, 'WORK_ORDER')
      techLockHolder = {
        ...holder,
        holderLabel: `${mc.trim()} ${ki.trim()}`.trim() || null,
      }
      techLockTechs = assignedTechs
      const claim = await claimWorkOrderTechLocks({ holder: techLockHolder, techs: techLockTechs, toast })
      if (!claim.ok) {
        await reclaimPendingInterruptionLock()
        return
      }
      techLockLeaseId = claim.leaseId
    }
    const statusHistory = appendStatusHistoryEntry([], effectiveStatus, {
      nowIso: startTimestamp,
      techNames: assignedTechs,
    })

    const createdByName = user?.username || user?.full_name || 'ช่างประจำกะ'
    let payload = {
      // Modern CMMS columns
      Job_ID: jobId,
      StartDate: startDate,
      StartTime: startTime,
      StartTimestamp: startTimestamp,
      MC: mc.trim(),
      KI: ki.trim(),
      Design: design.trim(),
      RollNo: rollNo.trim(),
      roll_no: rollNo.trim(),
      JobType: jobType,
      ProblemCause: problemCause || '',
      Technicians: assignedTechs.join(', '),
      Comment: detailText,
      Details: detailText,
      details: detailText,
      Status: effectiveStatus,
      StatusHistory: statusHistory,
      IsDeleted: false,
      CreatedBy: createdByName,
      Requester: createdByName,

      // If created directly as completed
      ...(isComp ? {
        EndDate: startDate,
        EndTime: startTime,
        EndTimestamp: startTimestamp,
        DateEnd: startTimestamp,
        WorkingDurationText: '0 วัน',
        WorkingHoursDecimal: 0,
        CompletedBy: createdByName,
      } : {}),

      // Legacy compatibility columns
      WO_ID: jobId,
      DateStart: startTimestamp,
      Tech: assignedTechs.join(', '),
      Problem: detailText,
      Detail: detailText,
      Priority: 'MEDIUM',
    }

    let createdJob = null
    try {
      createdJob = await saveJob(payload)
    } catch (err) {
      // Two clients can derive the same sequence from their own list, so the
      // unique `workorders.WO_ID` index rejects the loser. Retry once from a
      // fresh list with a newly generated Job ID; only the collision is retried.
      if (!isDuplicateWorkOrderIdError(err) || typeof workOrderApi?.list !== 'function') throw err
      const freshJobs = await workOrderApi.list()
      jobId = generateJobId(Array.isArray(freshJobs) ? freshJobs : [])
      payload = { ...payload, Job_ID: jobId, WO_ID: jobId }
      if (techLockTechs.length > 0) {
        // The claimed Job ID was never persisted (the create collided), so any
        // lease must be re-keyed to the regenerated id before retrying the
        // save. Re-claim even when the first claim returned no lease (an
        // already-owned pending lock for the same generated Job ID) so a
        // concurrent creator can never save without a lease for the new id.
        if (techLockLeaseId) {
          await releaseWorkOrderTechLocks({
            holder: techLockHolder,
            techs: techLockTechs,
            leaseId: techLockLeaseId,
          })
          techLockLeaseId = null
        }
        const rekeyedHolder = {
          ...(techLockHolder || resolveWorkOrderLockHolder(jobId, 'WORK_ORDER')),
          holderId: jobId,
          holderAliases: [jobId],
        }
        const reclaim = await claimWorkOrderTechLocks({
          holder: rekeyedHolder,
          techs: techLockTechs,
          toast,
        })
        if (!reclaim.ok) {
          await reclaimPendingInterruptionLock()
          return
        }
        techLockHolder = rekeyedHolder
        techLockLeaseId = reclaim.leaseId
      }
      try {
        createdJob = await saveJob(payload)
      } catch (retryErr) {
        if (isDuplicateWorkOrderIdError(retryErr)) {
          if (techLockLeaseId) {
            await releaseWorkOrderTechLocks({
              holder: techLockHolder,
              techs: techLockTechs,
              leaseId: techLockLeaseId,
            })
            techLockLeaseId = null
          }
          await reclaimPendingInterruptionLock()
          toast.error('เปิดใบสั่งงานไม่สำเร็จ', 'รหัสงาน (Job ID) ซ้ำกับผู้ใช้อื่น กรุณาลองใหม่อีกครั้ง')
          return
        }
        throw retryErr
      }
    }
    if (techLockLeaseId) {
      // Re-key the lease to the persisted row (create only had the Job ID).
      const createdId = createdJob?.id ?? createdJob?._id
      const commitHolder = {
        ...techLockHolder,
        holderId: String(createdId ?? createdJob?.WO_ID ?? jobId),
        holderAliases: [createdJob?.id, createdJob?._id, createdJob?.WO_ID, jobId]
          .filter((value) => value !== undefined && value !== null && String(value).trim() !== '')
          .map((value) => String(value).trim()),
      }
      const commit = await commitWorkOrderTechLocks({
        holder: commitHolder,
        techs: techLockTechs,
        leaseId: techLockLeaseId,
      })
      if (!commit.ok) {
        // The row was saved but the lease could not be confirmed: never leave
        // an unlocked IN_PROGRESS row (or a fake success) behind.
        await releaseWorkOrderTechLocks({
          holder: techLockHolder,
          techs: techLockTechs,
          leaseId: techLockLeaseId,
        })
        techLockLeaseId = null
        if (createdId && typeof removeJob === 'function') {
          try {
            await removeJob(createdId)
          } catch (rollbackErr) {
            console.warn('[startJob] Rollback after a failed technician lock commit failed:', rollbackErr)
            toast.error(
              'ยืนยันการล็อกช่างไม่สำเร็จ',
              `ไม่สามารถยกเลิกใบสั่งงาน ${jobId} ได้ กรุณาลบใบสั่งงานนี้ด้วยตนเองแล้วเริ่มงานใหม่`
            )
            return
          }
          await reclaimPendingInterruptionLock()
          toast.error('ยืนยันการล็อกช่างไม่สำเร็จ', `ยกเลิกใบสั่งงาน ${jobId} แล้ว กรุณาเริ่มงานใหม่อีกครั้ง`)
          return
        }
        toast.error(
          'ยืนยันการล็อกช่างไม่สำเร็จ',
          `ไม่สามารถยกเลิกใบสั่งงาน ${jobId} ได้ กรุณาลบใบสั่งงานนี้ด้วยตนเองแล้วเริ่มงานใหม่`
        )
        return
      }
      createdWorkOrderLockHolder = commitHolder
      techLockLeaseId = null
    }
    if (pendingInterruptionLink?.pulledFromJobId && pendingInterruptionLink?.interruptionLogId) {
      let linkResult = { ok: true, skipped: preLinkedSourceSkipped }
      if (preLinkedTargetJobId && String(preLinkedTargetJobId) !== String(jobId)) {
        await unlinkInterruptionTargetJob({
          pendingInterruptionLink,
          targetJobId: preLinkedTargetJobId,
          allJobs,
          workOrderApi,
          saveJob,
        })
        preLinkedTargetJobId = null
        linkResult = await linkInterruptionTargetJob({
          pendingInterruptionLink,
          targetJobId: jobId,
          allJobs,
          workOrderApi,
          saveJob,
        })
      } else if (!preLinkedTargetJobId && !preLinkedSourceSkipped) {
        linkResult = await linkInterruptionTargetJob({
          pendingInterruptionLink,
          targetJobId: jobId,
          allJobs,
          workOrderApi,
          saveJob,
        })
      }
      if (!linkResult?.ok) {
        // Approved G4 (BUG-013): never leave an unlinked interruption work
        // order behind. Delete the row just created and keep the source log
        // active so the user can retry the whole flow. The pending link is
        // cleared only after the rollback succeeded.
        const createdId = createdJob?.id ?? createdJob?._id
        const linkError = linkResult?.error?.message || ''
        if (!createdId || typeof removeJob !== 'function') {
          toast.error(
            'เชื่อมโยงงานแทรกไม่สำเร็จ',
            `ไม่สามารถยกเลิกใบสั่งงาน ${jobId} ได้ กรุณาลบใบสั่งงานนี้ด้วยตนเองแล้วเริ่มงานแทรกใหม่${linkError ? ` (${linkError})` : ''}`
          )
          return
        }
        try {
          await removeJob(createdId)
        } catch (rollbackErr) {
          console.warn('[startJob] Rollback of the interruption work order failed:', rollbackErr)
          toast.error(
            'เชื่อมโยงงานแทรกไม่สำเร็จ',
            `ไม่สามารถลบใบสั่งงาน ${jobId} ได้ กรุณาลบด้วยตนเองแล้วเริ่มงานแทรกใหม่${linkError ? ` (${linkError})` : ''}`
          )
          return
        }
        if (createdWorkOrderLockHolder?.holderId) {
          await releaseWorkOrderTechLocks({ holder: createdWorkOrderLockHolder })
        }
        await reclaimPendingInterruptionLock()
        toast.error(
          'เชื่อมโยงงานแทรกไม่สำเร็จ',
          `ยกเลิกใบสั่งงาน ${jobId} แล้ว กรุณาเริ่มงานแทรกอีกครั้ง${linkError ? ` (${linkError})` : ''}`
        )
        return
      }
      if (linkResult?.skipped) {
        toast.info(
          'ไม่พบรายการงานแทรกต้นทาง',
          'สร้างใบสั่งงานแล้ว แต่ไม่ได้เชื่อมโยงกับงานแทรก (รายการต้นทางอาจถูกลบไปแล้ว)'
        )
      }
      pendingInterruptionLock = null
      pendingInterruptionLockReleased = false
      setPendingInterruptionLink?.(null)
    }
    toast.success('เปิดใบสั่งงานสำเร็จ', `${jobId} (${mc} - ${ki})`)

    // Auto-sync PM work orders to Monthly PM Schedule (non-blocking async)
    if (String(payload.JobType || '').toUpperCase() === 'PM') {
      syncPMWorkOrderToMonthlySchedule(payload, cylinders).catch((e) => {
        console.warn('[WorkOrders] Failed to sync new PM work order to monthly schedule:', e)
      })
    }

    // Notify assigned technicians via LINE (Non-blocking async background)
    try {
      notifyLineWorkOrderAssigned(payload, assignedTechs, { technicians, systemUsers })
        .then((res) => {
          if (res?.ok && res.sentCount > 0) {
            toast.success('แจ้งเตือน LINE สำเร็จ 📲', `ส่งไปยัง ${res.recipientsText}`)
            if (res.techsWithoutLine?.length > 0) {
              toast.info('ช่างบางท่านยังไม่ได้ผูก LINE ID', res.techsWithoutLine.join(', '))
            }
          } else if (res?.reason === 'no_line_id') {
            toast.info('บันทึกใบสั่งงานแล้ว', `ช่างที่เลือก (${res.techsWithoutLine?.join(', ') || ''}) ยังไม่ได้ผูก LINE ID`)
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

    // Reset form
    setMc('')
    setKi('')
    setDesign('')
    setRollNo('')
    setJobType('REPAIR')
    setProblemCause('')
    setSelectedTechs([])
    setIsWaitingTech?.(false)
    setComment('')
    setStatus('IN_PROGRESS')
    setCreateModalOpen(false)
  } catch (err) {
    if (techLockLeaseId) {
      await releaseWorkOrderTechLocks({
        holder: techLockHolder,
        techs: techLockTechs,
        leaseId: techLockLeaseId,
      })
    }
    await reclaimPendingInterruptionLock()
    toast.error('ไม่สามารถเปิดใบสั่งงานได้', err?.message || String(err || ''))
  } finally {
    setSubmittingStart(false)
  }
}

// BUG-016: double-clicking "ยืนยันจบงาน" ran two completions because the
// `compSubmitting` guard flips only after the live-read await. The lock is
// taken before the first await and released in `finally`.
const inFlightCompletions = new Set()

export async function completeJob(deps = {}) {
  const { compJob } = deps
  if (!compJob) return
  const targetId = compJob.id || compJob.Job_ID || compJob['Job ID']
  const lockKey = String(targetId || '')
  if (lockKey && inFlightCompletions.has(lockKey)) return
  if (lockKey) inFlightCompletions.add(lockKey)
  try {
    await completeJobUnlocked(deps)
  } finally {
    if (lockKey) inFlightCompletions.delete(lockKey)
  }
}

async function completeJobUnlocked({
  compSubmitting, compJob, compEndDate, compEndTime, compCalcDuration,
  saveJob, setCompSubmitting, setCompleteModalOpen, setCompJob, toast, user, cylinders,
  allJobs = [],
  repairRequests = [], repairsLoaded = null, repairRequestApi = null, onRepairChanged = null,
  workOrderApi = null,
}) {
  if (compSubmitting) return
  if (!compJob) return
  if (!compEndDate || !compEndTime) {
    toast.warning('กรุณาระบุวันและเวลาจบงาน', 'ต้องเลือกวันที่และเวลาจบงานก่อนยืนยัน')
    return
  }
  const targetId = compJob.id || compJob.Job_ID || compJob['Job ID']
  // Capture the row the parent preview memo (`compCalcDuration`) was built from,
  // before the live read replaces `latestCompJob` (A6: live interruption logs).
  const snapshotCompJob = (Array.isArray(allJobs) && targetId
    ? allJobs.find((j) => j && (j.id === targetId || j.Job_ID === targetId || j['Job ID'] === targetId))
    : null) || compJob
  let latestCompJob = snapshotCompJob
  setCompSubmitting(true)
  try {
    // BUG-049: use the shared strict live reader so a deleted row is reported
    // instead of falling back to the snapshot and recreating it.
    const liveRead = await readLiveSourceJobResult({ job: snapshotCompJob, workOrderApi })
    if (liveRead.missing) {
      toast.warning('ใบสั่งงานถูกลบไปแล้ว', 'รายการนี้ถูกลบโดยผู้ใช้อื่น จึงไม่สามารถบันทึกได้ กรุณารีเฟรชข้อมูล')
      setCompleteModalOpen(false)
      setCompJob(null)
      return
    }
    latestCompJob = liveRead.job || snapshotCompJob
    // BUG-048: a cancelled row must be reopened to an active status before it
    // can be completed.
    if (getWorkOrderStatusMeta(latestCompJob.Status || latestCompJob.status).isCancelled) {
      toast.warning('ไม่สามารถจบงานได้', 'ต้อง reopen เป็นสถานะ active ก่อนจึงจะจบงานได้.')
      return
    }
    // BUG-068: another device already completed this row. Never overwrite its
    // end time/duration/completedBy from a stale complete dialog.
    if (getWorkOrderStatusMeta(latestCompJob.Status || latestCompJob.status).isCompleted) {
      toast.warning('จบงานแล้ว', 'งานนี้ถูกจบโดยผู้ใช้อื่นแล้ว กรุณารีเฟรชข้อมูล')
      return
    }
    if (!canUserCompleteJob(latestCompJob, user)) {
      toast.error('ไม่มีสิทธิ์กดจบงาน', getCompletionPermissionNotice(latestCompJob, user))
      return
    }
    let normalizedEndTime = normalizeEndTimeString(compEndTime)
    const parsedEnd = new Date(`${compEndDate}T${normalizedEndTime}`)
    if (Number.isNaN(parsedEnd.getTime())) {
      toast.error('วันเวลาจบงานไม่ถูกต้อง', 'กรุณาตรวจสอบวันที่และเวลาจบงาน')
      return
    }
    let endMs = parsedEnd.getTime()
    const startRaw = resolveWorkOrderStartValue(latestCompJob)
    if (shouldRejectEndBeforeStart(startRaw, parsedEnd)) {
      toast.error('เวลาจบงานไม่ถูกต้อง', 'เวลาจบงานต้องไม่ก่อนเวลาเริ่มงานเกิน 1 นาที กรุณาตรวจสอบอีกครั้ง')
      return
    }
    const startMs = startRaw ? new Date(startRaw).getTime() : NaN
    let clampedSameMinute = false
    if (Number.isFinite(startMs) && endMs < startMs && startMs - endMs < WORK_ORDER_END_START_TOLERANCE_MS) {
      endMs = startMs
      normalizedEndTime = format(new Date(startMs), 'HH:mm:ss')
      clampedSameMinute = true
    }
    const endTimestamp = new Date(endMs).toISOString()
    const existingInterruptions = getJobInterruptions(latestCompJob)
    const closedInterruptions = closeActiveInterruptionsAt(existingInterruptions, endTimestamp)
    const jobForDuration = closedInterruptions !== existingInterruptions
      ? { ...latestCompJob, Interruption_Logs: closedInterruptions }
      : latestCompJob
    // A6: the memoized duration was built from the snapshot's logs. A log added
    // by another device between opening the modal and confirming must feed the
    // saved duration, so recompute from the live row with the closed list.
    const snapshotInterruptions = getJobInterruptions(snapshotCompJob)
    const logsChanged = JSON.stringify(snapshotInterruptions) !== JSON.stringify(existingInterruptions)
    const snapshotStartRaw = String(resolveWorkOrderStartValue(snapshotCompJob) || '').trim()
    const liveStartRaw = String(startRaw || '').trim()
    const startChanged = (() => {
      if (!snapshotStartRaw && !liveStartRaw) return false
      const ma = Date.parse(snapshotStartRaw)
      const mb = Date.parse(liveStartRaw)
      if (Number.isFinite(ma) && Number.isFinite(mb)) return ma !== mb
      return snapshotStartRaw !== liveStartRaw
    })()
    const durationResult = (!clampedSameMinute && compCalcDuration && !logsChanged && !startChanged)
      ? compCalcDuration
      : computeCompleteDuration(jobForDuration, compEndDate, normalizedEndTime)
    const daysText = durationResult.daysText || (typeof durationResult.daysCount === 'number' ? `${durationResult.daysCount} วัน` : (durationResult.durationText && durationResult.durationText.includes('วัน') ? durationResult.durationText : '0 วัน'))
    const nextHistory = appendStatusHistoryEntry(parseStatusHistory(latestCompJob), 'COMPLETED', {
      nowIso: endTimestamp,
      techNames: latestCompJob.Technicians || latestCompJob.Tech || '',
    })

    const payload = {
      ...latestCompJob,
      ...(closedInterruptions.length > 0 ? { Interruption_Logs: closedInterruptions } : {}),
      EndDate: compEndDate,
      EndTime: normalizedEndTime,
      EndTimestamp: endTimestamp,
      DateEnd: endTimestamp,
      Duration: durationResult.netHoursDecimal,
      WorkingHoursDecimal: durationResult.netHoursDecimal,
      WorkingDurationText: daysText,
      GrossDurationHours: durationResult.grossHoursDecimal,
      GrossDurationText: durationResult.grossDurationText,
      OffShiftDurationHours: durationResult.offShiftHoursDecimal,
      OffShiftDurationText: durationResult.offShiftDurationText,
      SundayDurationHours: durationResult.sundayHoursDecimal,
      SundayDurationText: durationResult.sundayDurationText,
      LostDurationHours: durationResult.lostHoursDecimal,
      LostDurationText: durationResult.lostDurationText,
      Status: 'COMPLETED',
      StatusHistory: nextHistory,
      CompletedBy: user?.username || user?.full_name || 'ช่างประจำกะ',
    }

    await saveJob(payload, { expectedUpdatedAt: latestCompJob.updated_at })
    // BUG-081 v2: COMPLETED is terminal — release committed locks for the WO
    // holder (id/WO_ID/Job_ID aliases) only after the save has landed.
    await releaseWorkOrderTechLocks({
      holder: resolveWorkOrderLockHolder({ ...latestCompJob, ...payload }, 'WORK_ORDER'),
    })
    toast.success('บันทึกจบงานสำเร็จ', `${compJob.Job_ID || compJob['Job ID']} (${daysText})`)

    // Auto-sync PM work order completion to Monthly PM Schedule (non-blocking async)
    if (String(payload.JobType || compJob?.JobType || '').toUpperCase() === 'PM') {
      syncPMWorkOrderToMonthlySchedule(payload, cylinders).catch((e) => {
        console.warn('[WorkOrders] Failed to sync completed PM work order to monthly schedule:', e)
      })
    }

    // Auto-sync completion to linked repair request
    syncWorkOrderToRepairRequest(payload, {
      repairRequests,
      repairsLoaded,
      repairRequestApi,
      onRepairChanged,
    }).catch((e) => {
      console.warn('[WorkOrders] Failed to reverse sync completed work order to repair request:', e)
    })

    setCompleteModalOpen(false)
    setCompJob(null)
  } catch (err) {
    const handledDeleted = await handleDeletedWorkOrderWriteError({
      err,
      job: latestCompJob,
      workOrderApi,
      toast,
      onDeleted: () => {
        setCompleteModalOpen(false)
        setCompJob(null)
      },
    })
    if (!handledDeleted) {
      toast.error('ไม่สามารถบันทึกจบงานได้', err?.message || String(err || ''))
    }
  } finally {
    setCompSubmitting(false)
  }
}

const inFlightQuickStatus = new Set()

// BUG-064: a create-from-interruption must exempt both the source WO and the
// Repair Request linked to it (a lagging reverse sync may still hold the pulled
// technician under the repair id). Shared by startJob and the prefill filter.
export function resolveInterruptionBusyExemptIds({
  pulledFromJobId = null,
  allJobs = [],
  repairRequests = [],
  extraIds = [],
} = {}) {
  const ids = []
  const add = (id) => {
    if (id === null || id === undefined) return
    const text = String(id).trim()
    if (!text) return
    if (!ids.some((existing) => String(existing).trim() === text)) ids.push(text)
  }
  if (!pulledFromJobId) {
    extraIds.forEach(add)
    return ids
  }
  add(pulledFromJobId)
  const sourceJob = (Array.isArray(allJobs) ? allJobs : []).find(
    (j) =>
      j &&
      [j.id, j._id, j.Job_ID, j['Job ID'], j.WO_ID, j.wo_id].some(
        (v) => v !== null && v !== undefined && String(v) === String(pulledFromJobId)
      )
  ) || null
  add(resolveLinkedRepairRequestId(sourceJob, repairRequests))
  extraIds.forEach(add)
  return ids
}

// The availability map must ignore the Repair Request that produced this work
// order, otherwise its own technician blocks the WAITING_PARTS → IN_PROGRESS
// transition ("ช่างไม่ว่าง" false positive). Resolve the linked RR the same way
// the edit modal does (contract: `{ reqNo, reqId }`), with metadata/code
// fallbacks for rows whose RR is not in the loaded list.
export function resolveLinkedRepairRequestId(job, repairRequests = []) {
  if (!job) return null
  const linked = (Array.isArray(repairRequests) ? repairRequests : []).find(
    (r) => r && isWorkOrderLinkedToRepair(job, { reqNo: r.request_no, reqId: r.id ?? r._id })
  )
  // Match buildTechnicianAvailabilityMap's exclusion key (`id || request_no`).
  const linkedId = linked?.id ?? linked?.request_no ?? linked?._id ?? null
  if (linkedId) return linkedId

  const meta = job._rawRepairCommentMeta || null
  const metaId = meta?.req_id ?? meta?.reqId ?? meta?.request_id ?? meta?.request_no ?? null
  if (metaId) return metaId

  const woCode = String(job.WO_ID || job.Job_ID || job.wo_id || '').trim().toUpperCase()
  if (woCode.startsWith('WO-RR')) return woCode.slice(3)
  return null
}

// Was `const handleQuickStatusChange = async (job, nextStatusCode) => {...}`.
export async function quickStatusChange(deps = {}) {
  const { job, canEdit } = deps
  if (!job || !canEdit) return
  const lockKey = String(job.id || job._id || job.Job_ID || job.WO_ID || '')
  if (lockKey && inFlightQuickStatus.has(lockKey)) return
  if (lockKey) inFlightQuickStatus.add(lockKey)
  try {
    await quickStatusChangeUnlocked({ ...deps, lockKey })
  } finally {
    if (lockKey) inFlightQuickStatus.delete(lockKey)
  }
}

async function quickStatusChangeUnlocked({
  job, nextStatusCode, canEdit, openCompleteModal, openCancelModal,
  saveJob, toast, user, cylinders, allJobs = [],
  repairRequests = [], repairsLoaded = null, repairsError = null, repairRequestApi = null, onRepairChanged = null,
  workOrderApi = null, lockKey = '',
}) {
  if (!job || !canEdit) return
  // BUG-049: use the shared strict live reader; a deleted row warns and aborts.
  const liveRead = await readLiveSourceJobResult({ job, workOrderApi })
  if (liveRead.missing) {
    toast.warning('ใบสั่งงานถูกลบไปแล้ว', 'รายการนี้ถูกลบโดยผู้ใช้อื่น จึงไม่สามารถบันทึกได้ กรุณารีเฟรชข้อมูล')
    return
  }
  const liveJob = liveRead.job || job
  const nextMeta = getWorkOrderStatusMeta(nextStatusCode)
  const currentMeta = getWorkOrderStatusMeta(liveJob.Status)
  if (nextMeta.value === currentMeta.value) return

  // BUG-048: block CANCELLED -> COMPLETED (reopen to active first).
  if (nextMeta.isCompleted && currentMeta.isCancelled) {
    toast.warning('ไม่สามารถจบงานได้', 'ต้อง reopen เป็นสถานะ active ก่อนจึงจะจบงานได้.')
    return
  }

  if (nextMeta.isCompleted && !currentMeta.isCompleted) {
    if (!canUserCompleteJob(liveJob, user)) {
      toast.warning('ไม่มีสิทธิ์จบงาน', getCompletionPermissionNotice(liveJob, user))
      return
    }
    openCompleteModal(liveJob)
    return
  }

  // Cancelling must record a reason and a cancel daily log, so it never saves
  // straight from the quick select: route it to the reason modal instead.
  if (nextMeta.isCancelled && !currentMeta.isCancelled) {
    openCancelModal?.(liveJob)
    return
  }

  const techLockHolder = resolveWorkOrderLockHolder(liveJob, 'WORK_ORDER')
  let techLockTechs = []
  let techLockLeaseId = null
  try {
    const existingTechs = parseAssignedTechList(liveJob.Technicians || liveJob.Tech || '')
    // BUG-015: every transition into IN_PROGRESS needs a responsible technician
    // and a live availability check, including reopening a COMPLETED row.
    if (nextMeta.value === 'IN_PROGRESS') {
      if (existingTechs.length === 0) {
        toast.warning('กรุณาระบุช่างในหน้าแก้ไขใบสั่งงาน', 'สถานะ "กำลังทำ" ต้องมีช่างรับผิดชอบอย่างน้อย 1 คน')
        return
      }
      const availabilityWarning = resolveTechnicianAvailabilityWarning({
        techNames: existingTechs,
        availability: buildTechnicianAvailabilityMap({
          allJobs,
          repairRequests,
          currentJobId: lockKey,
          currentRepairId: resolveLinkedRepairRequestId(liveJob, repairRequests),
        }),
        repairsLoaded,
        repairsError,
      })
      if (availabilityWarning) {
        toast.warning(availabilityWarning.title, availabilityWarning.message)
        return
      }
    }
    const isReopening = isReopenTransition(currentMeta, nextMeta)
    const isSwitchingToWaitingTech = nextMeta.value === 'WAITING_TECH'
    const nextTechs = isSwitchingToWaitingTech ? '' : (liveJob.Technicians || liveJob.Tech || '')
    const nextHistory = appendStatusHistoryEntry(parseStatusHistory(liveJob), nextMeta.value, {
      nowIso: new Date().toISOString(),
      techNames: isSwitchingToWaitingTech ? [] : nextTechs,
    })
    const payload = {
      ...liveJob,
      ...(isReopening ? REOPEN_CLEAR_FIELDS : {}),
      ...(isSwitchingToWaitingTech ? { Technicians: '', Tech: '' } : {}),
      Status: nextMeta.value,
      StatusHistory: nextHistory,
      UpdatedBy: user?.username || user?.full_name || 'ผู้แก้ไข',
    }
    // BUG-081 v2: entering IN_PROGRESS claims the server lease before the save
    // so a technician busy on another device aborts here.
    techLockTechs = nextMeta.value === 'IN_PROGRESS' ? existingTechs : []
    if (techLockTechs.length > 0) {
      const claim = await claimWorkOrderTechLocks({ holder: techLockHolder, techs: techLockTechs, toast })
      if (!claim.ok) return
      techLockLeaseId = claim.leaseId
    }
    const savedJob = await saveJob(payload, { expectedUpdatedAt: liveJob.updated_at })
    // BUG-081 v2: a transition into IN_PROGRESS commits the claimed lease; a
    // transition leaving IN_PROGRESS (waiting statuses) frees the holder's
    // committed locks once the save has landed.
    if (techLockLeaseId) {
      const leaseId = techLockLeaseId
      techLockLeaseId = null
      const lockResult = await finalizePostSaveTechLocks({
        holder: techLockHolder,
        techs: techLockTechs,
        leaseId,
        saveJob,
        previousRow: liveJob,
        savedRow: savedJob,
        toast,
        rowLabel: liveJob.Job_ID || liveJob['Job ID'] || liveJob.WO_ID || liveJob.id,
      })
      // Never report success, sync PM/repair or close on an unconfirmed lease.
      if (!lockResult.ok) return
    } else if (techLockTechs.length === 0) {
      await releaseWorkOrderTechLocks({ holder: techLockHolder })
    }
    toast.success(`อัปเดตสถานะเป็น "${nextMeta.label}" สำเร็จ`, liveJob.Job_ID || liveJob['Job ID'])

    // Auto-sync status change to Monthly PM Schedule
    if (String(payload.JobType || liveJob.JobType || '').toUpperCase() === 'PM') {
      syncPMWorkOrderToMonthlySchedule(payload, cylinders).catch((e) => {
        console.warn('[WorkOrders] Failed to sync status change to monthly schedule:', e)
      })
    }

    // Auto-sync status change to linked repair request
    syncWorkOrderToRepairRequest(payload, {
      repairRequests,
      repairsLoaded,
      repairRequestApi,
      onRepairChanged,
    }).catch((e) => {
      console.warn('[WorkOrders] Failed to reverse sync quick status change to repair request:', e)
    })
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
      job: liveJob,
      workOrderApi,
      toast,
    })
    if (!handledDeleted) {
      toast.error('ไม่สามารถอัปเดตสถานะใบสั่งงานได้', err?.message || String(err || ''))
    }
  }
}
