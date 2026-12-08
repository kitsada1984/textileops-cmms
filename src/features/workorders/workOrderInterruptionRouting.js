import { isDeletedRecord } from './workOrderNormalize.js'
import { parseInterruptionTargetFromTitle, parseJobTechnicians } from './workOrderPendingMachines.js'

export const VALID_WO_JOB_TYPES = new Set(['REPAIR', 'DESIGN', 'PM', 'SETUP'])
export const ASSIGNED_WORKORDER_ROUTE_TYPES = new Set(['DESIGN', 'PM', 'SETUP'])

/**
 * Normalizes a raw JobType string against known work order types.
 */
export function normalizeJobType(value) {
  if (!value) return null
  const upper = String(value).trim().toUpperCase()
  return VALID_WO_JOB_TYPES.has(upper) ? upper : null
}

/**
 * Infers a work order JobType from a free-text interruption task title.
 * Used only as fallback when explicit target_job_type and target WorkOrder are absent.
 */
export function inferJobTypeFromTaskName(taskName = '') {
  const text = String(taskName || '').trim()
  if (!text) return null
  if (/\bPM\b|ล้างเครื่อง/i.test(text)) return 'PM'
  if (/เตรียมเครื่อง|\bSETUP\b|ขึ้นด้าย/i.test(text)) return 'SETUP'
  if (/ปรับแบบ|งานปรับ|ปรับเครื่อง|\bDESIGN\b/i.test(text)) return 'DESIGN'
  if (/ซ่อม|แจ้งซ่อม|แก้ไข|\bREPAIR\b/i.test(text)) return 'REPAIR'
  return null
}

/**
 * Extracts a Work Order reference code (JOB-xxx or WO-xxx excluding WO-RR) from a task title.
 */
export function extractWorkOrderRefFromTitle(taskName = '') {
  if (!taskName) return null
  const match = String(taskName).match(/\b(JOB-\d[\w-]*|WO-(?!RR)\d[\w-]*)\b/i)
  return match ? match[1].toUpperCase() : null
}

function readParam(params, key) {
  if (!params) return ''
  return typeof params.get === 'function' ? params.get(key) || '' : params[key] || ''
}

function getWorkOrderCode(wo) {
  if (!wo) return ''
  return String(wo.Job_ID || wo['Job ID'] || wo.WO_ID || wo.wo_id || wo.id || '').trim()
}

function isJobFinished(wo) {
  const status = String(wo?.Status || wo?.status || '').trim().toUpperCase()
  return status === 'COMPLETED' || status === 'CANCELLED' || status === 'เสร็จสิ้น' || status === 'ยกเลิก'
}

function matchesWorkOrderRef(wo, ref) {
  const keys = [wo.id, wo.Job_ID, wo['Job ID'], wo.WO_ID, wo.wo_id]
  return keys.some((val) => val && String(val) === ref)
}

function matchesWorkOrderByMcAndType(wo, mcNorm, typeNorm) {
  if (isJobFinished(wo)) return false
  const woMc = String(wo.MC || wo.mc || '').trim().toUpperCase()
  if (woMc !== mcNorm) return false
  if (!typeNorm) return true
  const woType = normalizeJobType(wo.JobType || wo.Job_Type || wo.job_type) || 'REPAIR'
  return woType === typeNorm
}

/**
 * Resolves the target WorkOrder record in `allJobs` assigned for an interruption.
 */
export function findTargetWorkOrderForInterruption({
  allJobs = [],
  targetJobId = '',
  targetMc = '',
  jobType = null,
  techName = '',
  taskName = '',
} = {}) {
  if (!Array.isArray(allJobs) || allJobs.length === 0) return null
  const activeJobs = allJobs.filter((j) => j && !isDeletedRecord(j))

  const explicitRef = String(targetJobId || extractWorkOrderRefFromTitle(taskName) || '').trim()
  if (explicitRef) {
    const refMatch = activeJobs.find((j) => matchesWorkOrderRef(j, explicitRef))
    if (refMatch) return refMatch
  }

  const mcNorm = String(targetMc || '').trim().toUpperCase()
  if (!mcNorm) return null

  const typeNorm = normalizeJobType(jobType)
  const candidates = activeJobs.filter((j) => matchesWorkOrderByMcAndType(j, mcNorm, typeNorm))
  if (candidates.length === 0) return null

  if (techName) {
    const techMatch = candidates.find((j) => parseJobTechnicians(j).includes(String(techName).trim()))
    if (techMatch) return techMatch
  }
  return candidates[0]
}

function isRepairOpenForMc(repair, mcNorm) {
  const rMc = String(repair.machine_mc || repair.MC || '').trim().toUpperCase()
  if (rMc !== mcNorm) return false
  const rStatus = String(repair.status || '').trim().toUpperCase()
  return rStatus !== 'COMPLETED' && rStatus !== 'CANCELLED' && rStatus !== 'REJECTED'
}

// Only genuinely open Repair Requests may be matched for an interruption.
// COMPLETED / CANCELLED / REJECTED records must fall through to the normal
// assigned-WorkOrder route instead of reopening a finished repair form.
const OPEN_REPAIR_STATUS_VALUES = new Set(['PENDING', 'APPROVED', 'IN_PROGRESS', 'WAIT_PARTS'])

export function isOpenRepairRequestStatus(status) {
  const normalized = String(status || '').trim().toUpperCase()
  if (!normalized) return false
  return OPEN_REPAIR_STATUS_VALUES.has(normalized) || normalized.startsWith('WAITING_')
}

function findRepairRequestByRef({ repairRequests = [], reqId = '' } = {}) {
  const reqNorm = String(reqId || '').trim()
  if (!reqNorm || !Array.isArray(repairRequests)) return null
  return repairRequests.find(
    (r) =>
      r &&
      !isDeletedRecord(r) &&
      (String(r.id ?? '') === reqNorm || String(r.request_no ?? '') === reqNorm)
  ) || null
}

/**
 * Matches a non-completed Repair Request record for a given reqId or machine MC.
 */
export function findMatchingRepairRequest({ repairRequests = [], reqId = '', targetMc = '' } = {}) {
  if (!Array.isArray(repairRequests) || repairRequests.length === 0) return null
  const reqNorm = String(reqId || '').trim()
  const mcNorm = String(targetMc || '').trim().toUpperCase()

  return (
    repairRequests.find((r) => {
      if (!r || isDeletedRecord(r)) return false
      if (reqNorm) {
        const matchesRef = String(r.id) === reqNorm || String(r.request_no) === reqNorm
        return matchesRef && isOpenRepairRequestStatus(r.status)
      }
      return mcNorm ? isRepairOpenForMc(r, mcNorm) : false
    }) || null
  )
}

/**
 * Resolves the authoritative JobType for an interruption acceptance deep link.
 */
export function resolveInterruptionJobType({
  urlJobType = '',
  logEntry = null,
  targetWorkOrder = null,
  reqId = '',
  matchedRepairRequest = null,
} = {}) {
  const explicit = normalizeJobType(urlJobType) || normalizeJobType(logEntry?.target_job_type)
  if (explicit) return explicit

  const woType = normalizeJobType(targetWorkOrder?.JobType || targetWorkOrder?.Job_Type || targetWorkOrder?.job_type)
  if (woType) return woType

  if (reqId || matchedRepairRequest) return 'REPAIR'

  return inferJobTypeFromTaskName(logEntry?.task_name) || 'REPAIR'
}

function extractAcceptParams(searchParams, logEntry) {
  const parsed = parseInterruptionTargetFromTitle(logEntry?.task_name)
  const urlJobType = readParam(searchParams, 'jobType')
  const urlTargetJobId = readParam(searchParams, 'targetJobId')
  const urlReqId = readParam(searchParams, 'reqId')
  const urlSerial = readParam(searchParams, 'serial')
  const urlMc = readParam(searchParams, 'targetMc')
  const techName = readParam(searchParams, 'tech')

  return {
    urlJobType,
    techName,
    finalMc: urlMc || logEntry?.target_mc || parsed.mc || '',
    rawReqId: urlReqId || logEntry?.target_req_id || parsed.reqNo || '',
    rawSerial: urlSerial || logEntry?.target_serial || '',
    rawTargetJobId: urlTargetJobId || logEntry?.target_job_id || '',
  }
}

function buildRepairFormRoute({ matchedRepair, rawReqId, rawSerial, finalMc, techName, effectiveJobType, rawTargetJobId }) {
  const resolvedReqId = rawReqId || matchedRepair?.id || matchedRepair?.request_no || ''
  const resolvedSerial = rawSerial || matchedRepair?.cylinder_serial || ''

  if (resolvedReqId) {
    const redirectSerial = resolvedSerial || finalMc || 'MCH'
    return {
      routeType: 'REPAIR_FORM',
      jobType: 'REPAIR',
      reqId: resolvedReqId,
      serial: redirectSerial,
      // Only an explicitly requested RepairRequest may be auto-approved.
      // A machine-matched RR is never assumed to be the interruption target.
      shouldAutoApprove: Boolean(rawReqId) && matchedRepair?.status === 'PENDING',
      url: `/repair/${encodeURIComponent(redirectSerial)}?req=${encodeURIComponent(resolvedReqId)}&step=complete`,
    }
  }

  if (resolvedSerial || finalMc) {
    const redirectSerial = resolvedSerial || finalMc
    return {
      routeType: 'REPAIR_FORM',
      jobType: 'REPAIR',
      reqId: null,
      serial: redirectSerial,
      shouldAutoApprove: false,
      url: `/repair/${encodeURIComponent(redirectSerial)}?step=report`,
    }
  }

  return {
    routeType: 'WORKORDER_ASSIGNED',
    jobType: effectiveJobType,
    targetJobId: rawTargetJobId,
    searchQuery: techName || '',
  }
}

/**
 * Determines the post-acceptance destination for `action=accept_interrupt`:
 * 1) REPAIR interruptions -> step-by-step repair form (`/repair/...`)
 * 2) DESIGN / PM / SETUP interruptions -> assigned work orders page (`/workorders`)
 */
export function resolveInterruptionAcceptAction({
  searchParams,
  logEntry = null,
  allJobs = [],
  repairRequests = [],
} = {}) {
  const ctx = extractAcceptParams(searchParams, logEntry)
  const hintType =
    normalizeJobType(ctx.urlJobType) ||
    normalizeJobType(logEntry?.target_job_type) ||
    inferJobTypeFromTaskName(logEntry?.task_name)

  const targetWorkOrder = findTargetWorkOrderForInterruption({
    allJobs,
    targetJobId: ctx.rawTargetJobId,
    targetMc: ctx.finalMc,
    jobType: hintType,
    techName: ctx.techName,
    taskName: logEntry?.task_name,
  })

  const woType = normalizeJobType(targetWorkOrder?.JobType || targetWorkOrder?.Job_Type || targetWorkOrder?.job_type)
  const preType = normalizeJobType(ctx.urlJobType) || normalizeJobType(logEntry?.target_job_type) || woType

  // A targeted Work Order (explicit target_job_id or JOB-/WO- ref in the title)
  // always routes to Work Order assignment, even for REPAIR. Never machine-match
  // an unrelated open RepairRequest in that case; only an explicit reqId may
  // still resolve to the repair form.
  const explicitWorkOrderRef = String(
    ctx.rawTargetJobId || extractWorkOrderRefFromTitle(logEntry?.task_name) || ''
  ).trim()
  const hasExplicitWorkOrderTarget = Boolean(explicitWorkOrderRef)

  const shouldMatchRepair = hasExplicitWorkOrderTarget
    ? Boolean(String(ctx.rawReqId || '').trim())
    : !ASSIGNED_WORKORDER_ROUTE_TYPES.has(preType)
  const matchedRepair = shouldMatchRepair
    ? findMatchingRepairRequest({ repairRequests, reqId: ctx.rawReqId, targetMc: ctx.finalMc })
    : null

  // An explicit reqId that resolves to a closed Repair Request is not a valid
  // interruption target; fall through to the assigned WorkOrder route instead
  // of reopening the repair form for a finished repair.
  const explicitReqRecord = String(ctx.rawReqId || '').trim()
    ? findRepairRequestByRef({ repairRequests, reqId: ctx.rawReqId })
    : null
  const explicitReqIsClosed = Boolean(explicitReqRecord) && !isOpenRepairRequestStatus(explicitReqRecord.status)

  const effectiveJobType = resolveInterruptionJobType({
    urlJobType: ctx.urlJobType,
    logEntry,
    targetWorkOrder,
    reqId: ctx.rawReqId,
    matchedRepairRequest: matchedRepair,
  })

  const mustRouteToWorkOrder =
    explicitReqIsClosed ||
    (hasExplicitWorkOrderTarget && !String(ctx.rawReqId || '').trim())
  if (mustRouteToWorkOrder || ASSIGNED_WORKORDER_ROUTE_TYPES.has(effectiveJobType)) {
    const woCode = getWorkOrderCode(targetWorkOrder)
    return {
      routeType: 'WORKORDER_ASSIGNED',
      jobType: effectiveJobType,
      targetJobId: woCode || explicitWorkOrderRef,
      searchQuery: woCode || explicitWorkOrderRef || ctx.finalMc || ctx.techName || '',
    }
  }

  return buildRepairFormRoute({
    matchedRepair,
    rawReqId: ctx.rawReqId,
    rawSerial: ctx.rawSerial,
    finalMc: ctx.finalMc,
    techName: ctx.techName,
    effectiveJobType,
    rawTargetJobId: ctx.rawTargetJobId,
  })
}
