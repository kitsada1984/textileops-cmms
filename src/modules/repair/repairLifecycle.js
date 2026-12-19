/**
 * src/modules/repair/repairLifecycle.js
 * Deep module encapsulating Repair Request lifecycle operations:
 * - Schema-resilient Supabase & Cloudflare D1 mutations (automatic retry when DB schema lacks columns)
 * - Whitelist sanitization of database columns preventing SQL errors from in-memory UI fields
 * - Transparent entity normalization
 * - Decoupled multi-channel notification dispatching
 */

import { db } from '../../api/dbClient'
import { WorkOrderAPI, RepairRequestAPI } from '../../api/entities'
import { triggerLocalTableChange } from '../../api/realtimeSync'
import { normalizeRepairRecord, encodeRepairProblemDescription, buildRepairProblemDescriptionMeta } from './repairNormalizer'
import { buildRepairWorkOrderPayload, durationHoursBetween, parseLogsArray, writeSyncedWorkOrder } from './repairWorkOrderSync'
import { parseStatusHistory, appendStatusHistoryEntry } from './statusHistory'
import { closeActiveInterruptionsAt } from '../../features/workorders/workOrderInterruptions'
import { isMissingRowErrorStrict } from '../../utils/inventory'
import {
  dispatchNewRepairNotification,
  dispatchTechnicianAssignedNotification,
  dispatchRepairCompletedNotification,
} from './repairDispatcher'

// Missing-column error patterns from both database backends:
// - Supabase: "Could not find the 'Design' column of 'repair_requests' in the schema cache"
// - Cloudflare D1: "table repair_requests has no column named Design" / "no such column: Design"
const MISSING_COLUMN_RES = [
  /Could not find the '([^']+)' column/i,
  /has no column named ["']?([^"',\s:)]+)/i,
  /no such column: ["']?([^"',\s:]+)/i,
]

/** Column names that really exist in the repair_requests table (D1 + Supabase), plus schema-retryable columns. */
export const REPAIR_REQUEST_COLUMNS = new Set([
  'id',
  'request_no',
  'cylinder_serial',
  'cylinder_location',
  'cylinder_standard',
  'problem_description',
  'reported_by',
  'status',
  'technician_name',
  'approval_notes',
  'approved_at',
  'approved_by',
  'repair_details',
  'parts_used',
  'completed_at',
  'completed_by',
  'machine_mc',
  'problem_cause',
  'created_at',
  'updated_at',
  // Completion durations/interruptions are encoded in the PROD meta inside
  // `problem_description`: D1 has no columns for them, and sending them as
  // columns burned one 500 per field before the schema retry dropped them.
  // Optional schema columns that might exist in future/custom DB schemas:
  'repair_type',
  'Design',
  'KI',
  'roll_no',
  'priority',
])

/**
 * Strips unknown/virtual in-memory fields (such as raw_problem_description,
 * duplicate casing aliases, and UI helper fields) before database mutations.
 * @param {object} payload
 * @returns {object} Clean payload with only valid column keys
 */
const REPAIR_NULLABLE_EMPTY_FIELDS = new Set(['approved_at', 'completed_at', 'KI', 'roll_no'])

export function sanitizeRepairRequestPayload(payload) {
  if (!payload || typeof payload !== 'object') return {}
  const sanitized = {}
  for (const [key, value] of Object.entries(payload)) {
    if (!REPAIR_REQUEST_COLUMNS.has(key)) continue
    if (REPAIR_NULLABLE_EMPTY_FIELDS.has(key) && typeof value === 'string' && value.trim() === '') {
      sanitized[key] = null
      continue
    }
    sanitized[key] = value
  }
  return sanitized
}

function findMissingColumn(message) {
  const msg = String(message || '')
  for (const re of MISSING_COLUMN_RES) {
    const m = msg.match(re)
    if (m) return m[1]
  }
  return null
}

/**
 * Executes a database query with automated missing-column retry loop.
 * If the schema has not migrated certain columns, removes the offending
 * column from payload and retries seamlessly up to 20 times.
 * @param {object} payload Mutation payload
 * @param {Function} executeQuery Function that executes the database request
 */
async function runWithSchemaRetry(payload, executeQuery) {
  const currentPayload = sanitizeRepairRequestPayload(payload)
  let lastResult = await executeQuery(currentPayload)
  let retryCount = 0

  while (lastResult.error && retryCount < 20) {
    retryCount++
    const errMsg = String(lastResult.error.message || '')
    const missingCol = findMissingColumn(errMsg)
    if (missingCol && missingCol in currentPayload) {
      console.warn(`[RepairLifecycle] Column '${missingCol}' not found in DB schema - removing and retrying (attempt ${retryCount})`)
      delete currentPayload[missingCol]
      lastResult = await executeQuery(currentPayload)
    } else {
      break
    }
  }

  if (lastResult.error) {
    throw lastResult.error
  }

  return { data: lastResult.data, effectivePayload: currentPayload }
}

function emitRepairTableChange(eventType, payload = {}) {
  try {
    triggerLocalTableChange('repair_requests', { eventType, ...payload })
  } catch (err) {
    console.warn('[RepairLifecycle] Realtime emit warning:', err)
  }
}

/**
 * Step 1: Create a new Repair Request.
 * @param {object} rawPayload Payload containing machine, cylinder, problem, priority, etc.
 * @param {object} options Optional parameters: { cylinder, skipNotification }
 * @returns {Promise<{ ok: boolean, data: object }>}
 */
export async function createRepairRequest(rawPayload, options = {}) {
  const { cylinder = null, skipNotification = false } = options
  const isEasy = rawPayload.repair_type === 'EASY' || (rawPayload.repair_type !== 'COMPLEX' && rawPayload.status === 'APPROVED')
  const insertTimestamp = new Date().toISOString()
  const preparedPayload = isEasy
    ? {
        ...rawPayload,
        status: !rawPayload.status || rawPayload.status === 'PENDING' ? 'APPROVED' : rawPayload.status,
        approved_by: rawPayload.approved_by || 'ผู้แจ้งซ่อม (งานง่าย)',
        approved_at: rawPayload.approved_at || insertTimestamp,
        // The reverse sync CASes on this version; stamp it on every insert so a
        // schema without a default still produces a usable token.
        updated_at: rawPayload.updated_at || insertTimestamp,
      }
    : { ...rawPayload, updated_at: rawPayload.updated_at || insertTimestamp }

  const { data: insertedData, effectivePayload } = await runWithSchemaRetry(preparedPayload, (payload) =>
    db.from('repair_requests').insert(payload).select().single()
  )

  const normalized = normalizeRepairRecord({
    ...(insertedData || {}),
    repair_type: rawPayload.repair_type || (isEasy ? 'EASY' : 'COMPLEX'),
    Design: rawPayload.Design || insertedData?.Design,
    KI: rawPayload.KI ?? insertedData?.KI,
    roll_no: rawPayload.roll_no ?? insertedData?.roll_no,
    machine_mc: rawPayload.machine_mc || insertedData?.machine_mc || cylinder?.NewMC,
    cylinder_serial: rawPayload.cylinder_serial || cylinder?.Serial_NOW || insertedData?.cylinder_serial,
    technician_name: isEasy ? (rawPayload.technician_name || insertedData?.technician_name) : insertedData?.technician_name,
    status: insertedData?.status || preparedPayload.status || (isEasy ? 'APPROVED' : 'PENDING'),
    approved_by: isEasy ? (rawPayload.approved_by || 'ผู้แจ้งซ่อม (งานง่าย)') : insertedData?.approved_by,
  })

  emitRepairTableChange('INSERT', { new: normalized })

  if (!skipNotification) {
    // Non-blocking notification dispatch
    dispatchNewRepairNotification(normalized, cylinder, isEasy).catch((err) => {
      console.warn('[RepairLifecycle] Notification dispatch warning:', err)
    })
  }

  // The D1 insert path silently renumbers a duplicate `request_no` (the B7
  // contract). Report it so the UI can tell the user their number changed.
  const requestedRequestNo = String(rawPayload.request_no || '').trim()
  const savedRequestNo = String(insertedData?.request_no || normalized.request_no || '').trim()
  const requestNoReplaced = Boolean(
    requestedRequestNo && savedRequestNo && requestedRequestNo !== savedRequestNo
  )

  return { ok: true, data: normalized, effectivePayload, requestNoReplaced, requestedRequestNo }
}

async function readLiveRepairHistoryRow(idField, id) {
  try {
    const q = db.from('repair_requests').select('*').eq(idField, id)
    const res = typeof q.maybeSingle === 'function' ? await q.maybeSingle() : await q.single()
    return res?.data || null
  } catch {
    return null
  }
}

async function persistEncodedStatusHistory(updatedData, idField, id, targetStatus, { nowIso, techNames }) {
  if (!updatedData?.problem_description && !updatedData?.raw_problem_description) {
    return { encoded: null, persisted: true, error: null }
  }
  // The first write already published a fresh `updated_at`. Stamp this second
  // write with a new value and CAS on the version the first write returned.
  // A conflict means another device edited the repair in between: retry once
  // from the live row so the timeline entry is merged instead of dropped.
  let baseRow = updatedData
  let lastError = null
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const existingNorm = normalizeRepairRecord(baseRow)
    const nextHist = appendStatusHistoryEntry(parseStatusHistory(baseRow), targetStatus, {
      nowIso,
      techNames,
    })
    const encoded = encodeRepairProblemDescription(existingNorm.problem_description || '', {
      Design: existingNorm.Design,
      KI: existingNorm.KI,
      roll_no: existingNorm.roll_no,
      priority: existingNorm.priority,
      repair_type: existingNorm.repair_type,
      problem_cause: existingNorm.problem_cause,
      status_history: nextHist,
      interruption_logs: existingNorm.interruption_logs,
      gross_duration_hours: existingNorm.gross_duration_hours,
      sunday_duration_hours: existingNorm.sunday_duration_hours,
      lost_duration_hours: existingNorm.lost_duration_hours,
      net_working_hours: existingNorm.net_working_hours,
    })
    const historyTimestamp = new Date().toISOString()
    const versionFilter = baseRow?.updated_at || null
    try {
      const result = await runWithSchemaRetry({ problem_description: encoded, updated_at: historyTimestamp }, (p) => {
        let q = db.from('repair_requests').update(p, { skipNotification: true }).eq(idField, id)
        if (versionFilter) q = q.eq('updated_at', versionFilter)
        q = q.select()
        return typeof q.maybeSingle === 'function' ? q.maybeSingle() : q.single()
      })
      if (result?.data) {
        return {
          encoded,
          persisted: true,
          error: null,
          updatedAt: result.data?.updated_at || historyTimestamp,
        }
      }
      lastError = Object.assign(new Error('ไม่พบข้อมูลใบแจ้งซ่อมสำหรับบันทึกประวัติสถานะ'), {
        code: 'RECORD_CONFLICT',
      })
    } catch (error) {
      lastError = error
    }
    if (attempt === 1) break
    const fresh = await readLiveRepairHistoryRow(idField, id)
    if (!fresh) break
    baseRow = fresh
  }
  return { encoded: null, persisted: false, error: lastError }
}

/**
 * Step 2: Approve or Reject a Repair Request.
 * @param {string|number} id Repair request ID
 * @param {object} approvalPayload { status, technician_name, approval_notes, approved_by, approved_at }
 * @param {object} options Optional parameters: { skipNotification, expectedStatus }
 * @returns {Promise<{ ok: boolean, data: object }>}
 */
export async function approveRepairRequest(id, approvalPayload, options = {}) {
  const { skipNotification = false, expectedStatus = null } = options
  const status = approvalPayload.status || 'APPROVED'

  const payload = {
    status,
    technician_name: String(approvalPayload.technician_name || '').trim(),
    approval_notes: String(approvalPayload.approval_notes || '').trim(),
    approved_at: approvalPayload.approved_at || new Date().toISOString(),
    approved_by: String(approvalPayload.approved_by || 'Supervisor').trim(),
    updated_at: new Date().toISOString(),
  }

  const isReqNo = typeof id === 'string' && /^RR\d|^REQ-/i.test(id)
  const idField = isReqNo ? 'request_no' : 'id'

  const { data: updatedData } = await runWithSchemaRetry(payload, (p) => {
    let q = db.from('repair_requests').update(p, skipNotification ? { skipNotification: true } : undefined).eq(idField, id)
    if (expectedStatus) q = q.eq('status', expectedStatus)
    q = q.select()
    return typeof q.maybeSingle === 'function' ? q.maybeSingle() : q.single()
  })

  if (!updatedData) {
    if (expectedStatus) {
      throw Object.assign(new Error('ใบแจ้งซ่อมนี้ถูกดำเนินการโดยผู้ใช้อื่นแล้ว'), { code: 'RECORD_CONFLICT' })
    }
    throw new Error('ไม่พบข้อมูลใบแจ้งซ่อมในระบบ (อาจถูกลบแล้ว)')
  }

  const historyResult = await persistEncodedStatusHistory(updatedData, idField, id, status, {
    nowIso: payload.approved_at,
    techNames: payload.technician_name || '',
  })
  const resolvedProblemDesc = historyResult?.encoded
  if (historyResult?.persisted === false) {
    console.warn(
      '[RepairLifecycle] Status history write failed after approving; the status change is saved but the timeline entry is missing:',
      historyResult.error
    )
  }

  const normalized = normalizeRepairRecord({
    ...updatedData,
    ...payload,
    ...(historyResult?.updatedAt ? { updated_at: historyResult.updatedAt } : {}),
    ...(resolvedProblemDesc ? { problem_description: resolvedProblemDesc } : {}),
  })

  emitRepairTableChange('UPDATE', { new: normalized })

  if (!skipNotification && status === 'APPROVED') {
    dispatchTechnicianAssignedNotification(normalized).catch((err) => {
      console.warn('[RepairLifecycle] Technician notify warning:', err)
    })
  }

  return { ok: true, data: normalized, statusHistoryPersisted: historyResult?.persisted !== false }
}

/**
 * Step 3: Complete a Repair Request.
 * @param {string|number} id Repair request ID
 * @param {object} completionPayload Complete form data including duration, parts used, repair details
 * @param {object} options Optional parameters: { skipNotification }
 * @returns {Promise<{ ok: boolean, data: object }>}
 */
export async function completeRepairRequest(id, completionPayload, options = {}) {
  const { skipNotification = false, expectedStatus = null } = options
  const requestedStatus = completionPayload.status || 'COMPLETED'
  const targetRepairStatus = mapWorkOrderStatusToRepairStatus(requestedStatus) || 'COMPLETED'
  const isCompleted = targetRepairStatus === 'COMPLETED'
  const nowIso = completionPayload.completed_at || new Date().toISOString()

  // D1's repair_requests has no duration/interruption columns, so sending them
  // as columns burned one 500 per field and the values were dropped on reload.
  // They travel in the PROD meta instead (same carrier as Design/KI/history).
  const completionMeta = {
    interruption_logs: Array.isArray(completionPayload.interruption_logs)
      ? completionPayload.interruption_logs
      : [],
    gross_duration_hours: isCompleted ? (completionPayload.gross_duration_hours ?? null) : null,
    sunday_duration_hours: isCompleted ? (completionPayload.sunday_duration_hours ?? null) : null,
    lost_duration_hours: isCompleted ? (completionPayload.lost_duration_hours ?? null) : null,
    net_working_hours: isCompleted ? (completionPayload.net_working_hours ?? null) : null,
  }
  // Only rebuild the description when the caller supplied one: a caller that
  // omits it must not overwrite a description another device may have added.
  let encodedProblem = null
  if (completionPayload.problem_description) {
    const baseNorm = normalizeRepairRecord({ problem_description: completionPayload.problem_description })
    encodedProblem = encodeRepairProblemDescription(baseNorm?.problem_description || '', {
      Design: baseNorm?.Design,
      KI: baseNorm?.KI,
      roll_no: baseNorm?.roll_no,
      priority: baseNorm?.priority,
      repair_type: baseNorm?.repair_type,
      problem_cause: baseNorm?.problem_cause,
      status_history: baseNorm?.status_history,
      ...completionMeta,
    })
  }

  const payload = {
    status: targetRepairStatus,
    repair_details: String(completionPayload.repair_details || '').trim(),
    parts_used: completionPayload.parts_used || '',
    completed_at: isCompleted ? nowIso : null,
    completed_by: isCompleted ? String(completionPayload.completed_by || '').trim() : '',
    ...(completionPayload.machine_mc ? { machine_mc: completionPayload.machine_mc } : {}),
    ...(completionPayload.cylinder_serial ? { cylinder_serial: completionPayload.cylinder_serial } : {}),
    ...(completionPayload.technician_name !== undefined ? { technician_name: String(completionPayload.technician_name || '').trim() } : {}),
    ...(encodedProblem ? { problem_description: encodedProblem } : {}),
    updated_at: new Date().toISOString(),
  }

  const isReqNo = typeof id === 'string' && /^RR\d|^REQ-/i.test(id)
  const idField = isReqNo ? 'request_no' : 'id'

  const { data: updatedData } = await runWithSchemaRetry(payload, (p) => {
    let q = db.from('repair_requests').update(p, skipNotification ? { skipNotification: true } : undefined).eq(idField, id)
    if (expectedStatus) q = q.eq('status', expectedStatus)
    q = q.select()
    return typeof q.maybeSingle === 'function' ? q.maybeSingle() : q.single()
  })

  if (!updatedData) {
    throw new Error(
      expectedStatus
        ? 'สถานะใบแจ้งซ่อมเปลี่ยนไปแล้ว (อาจถูกยกเลิก/ปฏิเสธ/ปิดงาน) กรุณารีเฟรชแล้วลองใหม่'
        : 'ไม่พบข้อมูลใบแจ้งซ่อมในระบบ (อาจถูกลบแล้ว)'
    )
  }

  let historyResult = {
    encoded: encodedProblem || null,
    persisted: true,
    error: null,
  }
  if (!historyResult.encoded) {
    historyResult = await persistEncodedStatusHistory(updatedData, idField, id, targetRepairStatus, {
      nowIso,
      techNames: payload.completed_by || updatedData.technician_name || '',
    })
  }
  const resolvedProblemDesc = historyResult?.encoded
  if (historyResult?.persisted === false) {
    console.warn(
      '[RepairLifecycle] Status history write failed after completing; the completion is saved but the timeline entry is missing:',
      historyResult.error
    )
  }

  const normalized = normalizeRepairRecord({
    ...updatedData,
    ...payload,
    ...completionMeta,
    ...(historyResult?.updatedAt ? { updated_at: historyResult.updatedAt } : {}),
    ...(resolvedProblemDesc ? { problem_description: resolvedProblemDesc } : {}),
  })

  emitRepairTableChange('UPDATE', { new: normalized })

  if (isCompleted && !skipNotification) {
    dispatchRepairCompletedNotification(normalized).catch((err) => {
      console.warn('[RepairLifecycle] Completion notify warning:', err)
    })
  }

  return { ok: true, data: normalized, statusHistoryPersisted: historyResult?.persisted !== false }
}

/**
 * General update for admin / table view (RepairRequests page).
 * @param {string|number} id Repair request ID
 * @param {object} updatePayload Update fields
 * @returns {Promise<{ ok: boolean, data: object }>}
 */
export async function updateRepairRequest(id, updatePayload, options = {}) {
  const { skipNotification = false, expectedStatus = updatePayload?.__expectedStatus || null, expectedUpdatedAt = null } = options
  const cleanPayload = sanitizeRepairRequestPayload(updatePayload)
  delete cleanPayload.id
  // The writer owns the version: drop any caller snapshot (the modal spreads
  // the whole row) and stamp a fresh timestamp so CAS readers see this write.
  delete cleanPayload.updated_at
  cleanPayload.updated_at = new Date().toISOString()

  const isReqNo = typeof id === 'string' && /^RR\d|^REQ-/i.test(id)
  const idField = isReqNo ? 'request_no' : 'id'

  const { data: updatedData } = await runWithSchemaRetry(cleanPayload, (p) => {
    let q = db.from('repair_requests').update(p, skipNotification ? { skipNotification: true } : undefined).eq(idField, id)
    if (expectedStatus) q = q.eq('status', expectedStatus)
    if (expectedUpdatedAt) q = q.eq('updated_at', expectedUpdatedAt)
    q = q.select()
    return typeof q.maybeSingle === 'function' ? q.maybeSingle() : q.single()
  })

  if (!updatedData) {
    if (expectedUpdatedAt || expectedStatus) {
      throw Object.assign(
        new Error('ใบแจ้งซ่อมนี้ถูกแก้ไขหรือลบโดยผู้ใช้อื่น กรุณาโหลดใหม่แล้วลองอีกครั้ง'),
        { code: 'RECORD_CONFLICT' }
      )
    }
    throw new Error('ไม่พบข้อมูลใบแจ้งซ่อมในระบบ (อาจถูกลบแล้ว)')
  }

  const normalized = normalizeRepairRecord({
    ...updatedData,
    ...updatePayload,
    // The DB row owns the version; never re-publish a stale caller snapshot.
    updated_at: updatedData.updated_at ?? cleanPayload.updated_at,
  })

  emitRepairTableChange('UPDATE', { new: normalized })

  return { ok: true, data: normalized }
}

function parseCommentJson(raw) {
  if (!raw || typeof raw !== 'string') return null
  const s = raw.trim()
  if (!s.startsWith('{') || !s.endsWith('}')) return null
  try {
    return JSON.parse(s)
  } catch {
    return null
  }
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function matchesWoCode(wo, reqNoUpper, reqIdStr) {
  const woId = String(wo.WO_ID || wo.Job_ID || wo.wo_id || '').trim().toUpperCase()
  if (reqNoUpper && (woId === `WO-${reqNoUpper}` || woId === reqNoUpper)) return true
  if (reqIdStr && woId === `WO-${reqIdStr.toUpperCase()}`) return true
  return false
}

function matchesWoCommentMeta(wo, reqNoUpper, reqIdStr) {
  const commentMeta = parseCommentJson(wo.Comment) || parseCommentJson(wo.Problem)
  if (commentMeta) {
    const metaReqNo = String(commentMeta.request_no || '').trim().toUpperCase()
    const metaReqId = commentMeta.req_id != null ? String(commentMeta.req_id).trim() : ''
    if (reqNoUpper && metaReqNo === reqNoUpper) return true
    if (reqIdStr && metaReqId === reqIdStr) return true
    return false
  }
  const rawComment = String(wo.Comment || '')
  if (!rawComment.includes('synced_from_repair')) return false
  const reqNoMatch = reqNoUpper
    ? new RegExp(`"request_no"\\s*:\\s*"${escapeRegExp(reqNoUpper)}"`, 'i').test(rawComment)
    : false
  const reqIdMatch = reqIdStr
    ? new RegExp(`"req_id"\\s*:\\s*"?${escapeRegExp(reqIdStr)}(?=["\\s,}])`).test(rawComment)
    : false
  return Boolean(reqNoMatch || reqIdMatch)
}

/**
 * Checks if a work order is linked to a given repair request (by request_no or req_id).
 * Matches against WO_ID, Job_ID, and Comment/Problem metadata.
 * IMPORTANT: Criteria keys are `{ reqNo, reqId }` (not `request_no` / `id`).
 *
 * @param {Object} wo - Work order record
 * @param {{ reqNo?: string, reqId?: string|number }} [criteria] - Repair identifier criteria
 * @returns {boolean}
 */
export function isWorkOrderLinkedToRepair(wo, { reqNo = '', reqId = '' } = {}) {
  if (!wo) return false
  const reqNoUpper = String(reqNo || '').trim().toUpperCase()
  const reqIdStr = reqId != null ? String(reqId).trim() : ''
  if (!reqNoUpper && !reqIdStr) return false
  return matchesWoCode(wo, reqNoUpper, reqIdStr) || matchesWoCommentMeta(wo, reqNoUpper, reqIdStr)
}

async function resolveTargetRepairRecord(id, targetRecord, repairRequestApi) {
  if (targetRecord) return targetRecord
  if (!repairRequestApi) return null
  if (typeof repairRequestApi.getById === 'function') {
    const byId = await repairRequestApi.getById(id).catch(() => null)
    if (byId) return byId
  }
  if (typeof repairRequestApi.list !== 'function') return null
  const all = await repairRequestApi.list().catch(() => [])
  return (Array.isArray(all) ? all : []).find((r) => r && (r.id === id || r._id === id)) || null
}

async function deleteMatchingWorkOrders(workOrderApi, linkCriteria) {
  if (!workOrderApi || typeof workOrderApi.list !== 'function') return { deletedIds: [], failed: [] }
  let allWOs = []
  try {
    allWOs = await workOrderApi.list()
  } catch (err) {
    console.warn('[deleteRepairRequestCascade] Work order list warning:', err)
    return { deletedIds: [], failed: [{ id: null, error: err }] }
  }
  const matching = (Array.isArray(allWOs) ? allWOs : []).filter((wo) => isWorkOrderLinkedToRepair(wo, linkCriteria))
  if (typeof workOrderApi.delete !== 'function') return { deletedIds: [], failed: [] }

  const failed = []
  const results = await Promise.all(
    matching.map(async (wo) => {
      const woTargetId = wo.id || wo._id || wo.WO_ID
      if (!woTargetId) return null
      try {
        await workOrderApi.delete(woTargetId)
        return woTargetId
      } catch (err) {
        console.warn('[deleteRepairRequestCascade] Work order deletion warning:', err)
        failed.push({ id: woTargetId, error: err })
        return null
      }
    })
  )
  return { deletedIds: results.filter(Boolean), failed }
}

/**
 * Deletes a repair request and cascades deletion to any corresponding
 * work orders that were auto-created/synced in the workorders table.
 */
export async function deleteRepairRequestCascade(id, {
  targetRecord = null,
  workOrderApi = WorkOrderAPI,
  repairRequestApi = RepairRequestAPI,
} = {}) {
  const record = await resolveTargetRepairRecord(id, targetRecord, repairRequestApi)
  const reqNo = record?.request_no || ''
  const reqId = record?.id ?? id ?? ''

  if (repairRequestApi && typeof repairRequestApi.delete === 'function') {
    await repairRequestApi.delete(id)
  }
  const cascade = await deleteMatchingWorkOrders(workOrderApi, { reqNo, reqId })

  emitRepairTableChange('DELETE', { old: { id } })
  // The repair is already deleted; the caller must be able to warn that a
  // linked work order survived instead of reporting a clean success.
  return {
    ok: true,
    deletedRepairId: id,
    deletedRequestNo: reqNo,
    deletedWorkOrderIds: cascade.deletedIds,
    workOrderCascadeFailed: cascade.failed.length > 0,
    workOrderCascadeErrors: cascade.failed,
  }
}

const REPAIR_TO_WO_STATUS_MAP = {
  COMPLETED: 'COMPLETED',
  เสร็จสิ้น: 'COMPLETED',
  CANCELLED: 'CANCELLED',
  REJECTED: 'CANCELLED',
  ยกเลิก: 'CANCELLED',
  ไม่อนุมัติ: 'CANCELLED',
  WAIT_PARTS: 'WAITING_PARTS',
  WAITING_PARTS: 'WAITING_PARTS',
  รออะไหล่: 'WAITING_PARTS',
  WAITING_TECH: 'WAITING_TECH',
  รอช่าง: 'WAITING_TECH',
  PENDING: 'WAITING_TECH',
  รออนุมัติ: 'WAITING_TECH',
  WAITING_SUMMARY: 'WAITING_SUMMARY',
  รอสรุป: 'WAITING_SUMMARY',
  WAITING_DYE_TEST: 'WAITING_DYE_TEST',
  'รอเทส-ย้อม': 'WAITING_DYE_TEST',
  รอเทสย้อม: 'WAITING_DYE_TEST',
}

/**
 * Maps a Repair Request status into a canonical Work Order Status code.
 */
export function mapRepairStatusToWorkOrderStatus(rawStatus, techName = '') {
  const raw = String(rawStatus || '').trim()
  const upper = raw.toUpperCase()
  if (REPAIR_TO_WO_STATUS_MAP[upper]) return REPAIR_TO_WO_STATUS_MAP[upper]
  if (REPAIR_TO_WO_STATUS_MAP[raw]) return REPAIR_TO_WO_STATUS_MAP[raw]

  const cleanedTech = String(techName || '').trim()
  const hasTech = Boolean(cleanedTech && !['-', '—', '--'].includes(cleanedTech))
  return hasTech ? 'IN_PROGRESS' : 'WAITING_TECH'
}

function buildSyncedWoPayload(savedRecord, existingWo, woId, targetStatus, fallback) {
  const isClosed = targetStatus === 'COMPLETED' || targetStatus === 'CANCELLED'
  const techName =
    savedRecord.technician_name !== undefined
      ? savedRecord.technician_name
      : (fallback.technician_name || (targetStatus === 'COMPLETED' ? (savedRecord.completed_by || fallback.completed_by || 'ช่างซ่อมบำรุง') : ''))
  const cleanTechName = techName || (targetStatus === 'COMPLETED' ? (savedRecord.completed_by || fallback.completed_by || 'ช่างซ่อมบำรุง') : '')
  const existingStartTime = existingWo?.StartTime && !/^\d{1,2}:\d{2}(:\d{2})?$/.test(String(existingWo.StartTime).trim()) ? existingWo.StartTime : ''
  const existingEndTime = existingWo?.EndTime && !/^\d{1,2}:\d{2}(:\d{2})?$/.test(String(existingWo.EndTime).trim()) ? existingWo.EndTime : ''
  const startIso = savedRecord.approved_at || savedRecord.created_at || existingWo?.StartTimestamp || existingWo?.DateStart || existingStartTime || new Date().toISOString()
  const endIso = isClosed ? (savedRecord.completed_at || existingWo?.EndTimestamp || existingWo?.DateEnd || existingEndTime || new Date().toISOString()) : ''
  const existingMeta = existingWo ? parseCommentJson(existingWo.Comment) : null
  const computedDuration = durationHoursBetween(startIso, endIso)
  // Prefer the repair's own duration, then the actual start→end span, and only
  // then the WO comment mirror (which may hold a stale pause measurement).
  // durationHoursBetween floors at 0.25, so 0 is the "unknown" sentinel.
  const rawNetHours = savedRecord.net_working_hours ?? (computedDuration > 0 ? computedDuration : existingMeta?.net_working_hours ?? 0)
  const durationHours = targetStatus === 'COMPLETED' ? (Number.isFinite(Number(rawNetHours)) ? Number(rawNetHours) : 0) : 0
  const detail = savedRecord.repair_details || fallback.repair_details || existingMeta?.detail || existingWo?.Detail || ''

  const repairHistory = parseStatusHistory(savedRecord)
  const woHistory = existingWo ? parseStatusHistory(existingWo) : []
  const mergedHistory = repairHistory.length >= woHistory.length ? repairHistory : woHistory
  const liveDailyLogs = Array.isArray(existingMeta?.daily_logs)
    ? existingMeta.daily_logs
    : parseLogsArray(existingWo?.DailyLogs ?? existingWo?.daily_logs)
  const liveInterruptions = Array.isArray(existingMeta?.interruption_logs)
    ? existingMeta.interruption_logs
    : parseLogsArray(existingWo?.Interruption_Logs ?? existingWo?.interruption_logs)
  // A4: a terminal sync must not leave an active targetless log on the WO.
  // The server treats a fresh active log on a terminal source as authoritative
  // for the interruption lease TTL, which would block the pulled technicians
  // for up to 7 days. Close them at the repair's end instant, exactly as the
  // completion/cancel/edit paths do. Legacy/non-ISO end values must not be
  // written into end_time (duration would silently become 0).
  const parsedInterruptionEnd = Date.parse(String(endIso ?? ''))
  const interruptionEndIso = Number.isFinite(parsedInterruptionEnd)
    ? endIso
    : new Date().toISOString()
  const syncedInterruptions = isClosed
    ? closeActiveInterruptionsAt(liveInterruptions, interruptionEndIso)
    : liveInterruptions
  const clonedExistingMeta = existingMeta && typeof existingMeta === 'object' ? { ...existingMeta } : {}
  if (!isClosed) {
    delete clonedExistingMeta.net_working_hours
    delete clonedExistingMeta.gross_duration_hours
    delete clonedExistingMeta.sunday_duration_hours
    delete clonedExistingMeta.lost_duration_hours
    if (clonedExistingMeta._wo_meta && typeof clonedExistingMeta._wo_meta === 'object') {
      const cleanedWoMeta = { ...clonedExistingMeta._wo_meta }
      delete cleanedWoMeta.completed_by
      delete cleanedWoMeta.working_duration_text
      delete cleanedWoMeta.working_hours_decimal
      delete cleanedWoMeta.net_working_hours
      delete cleanedWoMeta.gross_hours
      delete cleanedWoMeta.gross_duration_hours
      delete cleanedWoMeta.off_shift_hours
      delete cleanedWoMeta.sunday_hours
      delete cleanedWoMeta.sunday_duration_hours
      delete cleanedWoMeta.lost_hours
      delete cleanedWoMeta.lost_duration_hours
      delete cleanedWoMeta.cancellation_reason
      if (Object.keys(cleanedWoMeta).length > 0) {
        clonedExistingMeta._wo_meta = cleanedWoMeta
      } else {
        delete clonedExistingMeta._wo_meta
      }
    }
  }
  const extraComment = {
    ...clonedExistingMeta,
    ...(Array.isArray(liveDailyLogs) && liveDailyLogs.length > 0 ? { daily_logs: liveDailyLogs } : {}),
    ...(Array.isArray(syncedInterruptions) && syncedInterruptions.length > 0 ? { interruption_logs: syncedInterruptions } : {}),
    ...(mergedHistory.length > 0 ? { status_history: mergedHistory } : {}),
    ...(fallback?.extraComment && typeof fallback.extraComment === 'object' ? fallback.extraComment : {}),
  }

  return buildRepairWorkOrderPayload({
    woId,
    record: { ...savedRecord, repair_details: detail },
    techName: cleanTechName,
    startIso,
    endIso,
    durationHours,
    detail,
    woStatus: targetStatus,
    extraComment,
  })
}

async function findExistingSyncedWorkOrder(workOrderApi, reqNo, reqId) {
  const existingWOs = await workOrderApi.list()
  if (!Array.isArray(existingWOs)) return null
  return existingWOs.find((wo) => isWorkOrderLinkedToRepair(wo, { reqNo, reqId })) || null
}

/**
 * One predicate for every repair <-> work-order sync caller. A transient live
 * read is normalized by the sync helper as `{action:'none', error}`, so callers
 * must treat both the failed action and an attached error as a failure.
 */
export function isRepairWorkOrderSyncFailure(result) {
  return Boolean(result?.action === 'failed' || result?.error)
}

/**
 * Live-read error codes that mean "this sync cannot proceed right now".
 * `SYNC_WO_MISSING` = the synced row is gone (never resurrect it);
 * `SYNC_WO_READ_FAILED` = a transient read failure (5xx/offline). Both are
 * recovered as a skipped sync: the repair write already succeeded, so the
 * mirror is left for the next repair edit to heal. Write errors never match.
 */
const RECOVERABLE_SYNC_READ_CODES = new Set(['SYNC_WO_MISSING', 'SYNC_WO_READ_FAILED'])

/**
 * Updates an already-synced work order through the shared live-row writer.
 * A failed/missing live read is fail-closed: never rebuild from the list
 * snapshot and never resurrect a deleted synced WO. Other failures (a second
 * CAS conflict, a write error) keep propagating to callers, which already
 * warn and continue.
 */
async function syncExistingWorkOrder({ savedRecord, existingWo, woId, targetStatus, fallback, workOrderApi }) {
  let updated
  try {
    updated = await writeSyncedWorkOrder({
      workOrderApi,
      matchedWo: existingWo,
      buildPayload: (live) => buildSyncedWoPayload(savedRecord, live, live.WO_ID || woId, targetStatus, fallback),
    })
  } catch (err) {
    if (!RECOVERABLE_SYNC_READ_CODES.has(err?.code) && !isMissingRowErrorStrict(err)) throw err
    console.warn('[syncRepairWorkOrderRecord] Live work-order read failed; skipping the sync:', err)
    return { action: 'none', workOrder: null, error: err }
  }
  return { action: updated ? 'updated' : 'none', workOrder: updated || null }
}

/**
 * Synchronizes a Repair Request into Work Orders:
 * - Creates a synced Work Order (`WO-{request_no}`) on first completion (or when `createIfMissing` is true).
 * - Updates an already-synced Work Order if the repair request is edited or reopened.
 */
export async function syncRepairWorkOrderRecord(savedRecord, {
  fallback = {},
  workOrderApi = WorkOrderAPI,
  createIfMissing = false,
} = {}) {
  if (!savedRecord || !workOrderApi || typeof workOrderApi.list !== 'function') {
    return { action: 'none', workOrder: null }
  }

  const reqNo = savedRecord.request_no || fallback.request_no || ''
  const reqId = savedRecord.id ?? savedRecord._id ?? ''
  const woId = `WO-${reqNo || `REQ-${String(reqId || Date.now()).slice(0, 6)}`}`
  const existingWo = await findExistingSyncedWorkOrder(workOrderApi, reqNo, reqId)

  const tech = savedRecord.technician_name !== undefined ? savedRecord.technician_name : fallback.technician_name
  const targetStatus = mapRepairStatusToWorkOrderStatus(savedRecord.status, tech)

  if (!existingWo) {
    if (!createIfMissing && String(savedRecord.status || '').trim().toUpperCase() !== 'COMPLETED') {
      return { action: 'none', workOrder: null }
    }
    const payload = buildSyncedWoPayload(savedRecord, null, woId, targetStatus, fallback)
    const created = typeof workOrderApi.create === 'function' ? await workOrderApi.create(payload) : payload
    return { action: 'created', workOrder: created || payload }
  }

  return syncExistingWorkOrder({ savedRecord, existingWo, woId, targetStatus, fallback, workOrderApi })
}

export const WO_TO_REPAIR_STATUS_MAP = {
  COMPLETED: 'COMPLETED',
  เสร็จสิ้น: 'COMPLETED',
  ซ่อมเสร็จ: 'COMPLETED',
  แก้ไขสำเร็จ: 'COMPLETED',
  CANCELLED: 'CANCELLED',
  ยกเลิก: 'CANCELLED',
  REJECTED: 'REJECTED',
  ไม่อนุมัติ: 'REJECTED',
  WAITING_PARTS: 'WAIT_PARTS',
  WAIT_PARTS: 'WAIT_PARTS',
  รออะไหล่: 'WAIT_PARTS',
  WAITING_TECH: 'WAITING_TECH',
  รอช่าง: 'WAITING_TECH',
  WAITING_SUMMARY: 'WAITING_SUMMARY',
  รอสรุป: 'WAITING_SUMMARY',
  WAITING_DYE_TEST: 'WAITING_DYE_TEST',
  'รอเทส-ย้อม': 'WAITING_DYE_TEST',
  รอเทสย้อม: 'WAITING_DYE_TEST',
  IN_PROGRESS: 'IN_PROGRESS',
  กำลังทำ: 'IN_PROGRESS',
}

/**
 * Maps a Work Order canonical status into a Repair Request status code.
 * Returns null if the status string is unrecognised (prevents silent drift).
 */
export function mapWorkOrderStatusToRepairStatus(woStatus) {
  const raw = String(woStatus || '').trim()
  if (!raw) return null
  const s = raw.toUpperCase()
  return WO_TO_REPAIR_STATUS_MAP[s] || WO_TO_REPAIR_STATUS_MAP[raw] || null
}

/**
 * Reverse syncs are fire-and-forget and each call rebuilds its patch from its
 * own work-order snapshot. Two overlapping syncs for the same work order (a
 * completion followed by a reopen) could therefore land in reverse order and
 * let the older COMPLETED patch win the retry, reverting the newer reopen.
 * Serialize them per work-order identity so the repair request is patched in
 * invocation order.
 */
const reverseSyncQueues = new Map()

function resolveReverseSyncKey(workOrder) {
  const raw = workOrder?.id || workOrder?.Job_ID || workOrder?.WO_ID || workOrder?.request_no
  const key = raw === undefined || raw === null ? '' : String(raw).trim()
  return key || 'unknown'
}

export function syncWorkOrderToRepairRequest(workOrder, options = {}) {
  const key = resolveReverseSyncKey(workOrder)
  const previous = reverseSyncQueues.get(key) || Promise.resolve()
  // A queued sync starts only after the previous sync for the same work order
  // settles; a failed sync must not poison the queue, so both outcomes
  // continue the chain.
  const run = previous.then(
    () => syncWorkOrderToRepairRequestNow(workOrder, options),
    () => syncWorkOrderToRepairRequestNow(workOrder, options)
  )
  const settled = run.then(() => undefined, () => undefined)
  reverseSyncQueues.set(key, settled)
  // Drop the queue entry once this sync is the tail again, so the map does not
  // grow per work order.
  settled.then(() => {
    if (reverseSyncQueues.get(key) === settled) reverseSyncQueues.delete(key)
  })
  return run
}

/**
 * Reverse sync: Synchronizes updates from a Work Order back into its linked Repair Request.
 * Hardened:
 * - Preserves PENDING / REJECTED approval gates (only supervisor approves/rejects).
 * - Clears completed_at when a previously finished job is reopened.
 * - Avoids full-table RR list() scans when parent state already provided loaded repairs.
 * - Reports failures cleanly via onRepairChanged({ type: 'sync_error' }) with no fake records.
 */
async function syncWorkOrderToRepairRequestNow(workOrder, {
  repairRequests = [],
  repairsLoaded = null,
  repairRequestApi = RepairRequestAPI,
  onRepairChanged = null,
} = {}) {
  if (!workOrder) return { action: 'none', record: null }

  const woCode = String(workOrder.WO_ID || workOrder.Job_ID || workOrder['Job ID'] || '').trim().toUpperCase()
  const rawComment = String(workOrder.Comment || '')
  const hasRepairLink =
    woCode.startsWith('WO-RR') ||
    rawComment.includes('synced_from_repair') ||
    rawComment.includes('"request_no"') ||
    rawComment.includes('"req_id"')

  if (!hasRepairLink) {
    return { action: 'none', record: null }
  }

  let targetRepair = (Array.isArray(repairRequests) ? repairRequests : []).find((r) =>
    r && isWorkOrderLinkedToRepair(workOrder, { reqNo: r.request_no, reqId: r.id ?? r._id })
  )

  const alreadyLoaded = repairsLoaded === true || (Array.isArray(repairRequests) && repairRequests.length > 0)
  if (!targetRepair && !alreadyLoaded && repairRequestApi && typeof repairRequestApi.list === 'function') {
    const fetched = await repairRequestApi.list().catch(() => [])
    targetRepair = (Array.isArray(fetched) ? fetched : []).find((r) =>
      r && isWorkOrderLinkedToRepair(workOrder, { reqNo: r.request_no, reqId: r.id ?? r._id })
    )
  }

  if (!targetRepair) {
    return { action: 'none', record: null }
  }

  const targetId = targetRepair.id ?? targetRepair._id
  if (!targetId) return { action: 'none', record: null }

  const nextStatus = mapWorkOrderStatusToRepairStatus(workOrder.Status)

  // The caller's list entry can be minutes old. Build the patch from the live
  // row and CAS on its version: a repair cancelled/finished on another device
  // must not be resurrected by a stale work-order save, and concurrent timeline
  // or metadata writes must not be clobbered.
  let liveRepair = targetRepair
  let liveRead = false
  if (repairRequestApi && typeof repairRequestApi.get === 'function') {
    try {
      const fetched = await repairRequestApi.get(targetId)
      if (fetched) {
        liveRepair = fetched
        liveRead = true
      }
    } catch (err) {
      if (isMissingRowErrorStrict(err)) {
        return { action: 'none', record: null }
      }
      // Transient read failure: keep the list snapshot (previous behavior); a
      // stale version still fails the CAS instead of overwriting silently.
    }
  }
  // Fail closed when the live row has no version token: an unguarded write
  // would let a minutes-old snapshot resurrect a cancelled/completed repair.
  if (liveRead && !liveRepair.updated_at) {
    const versionErr = Object.assign(
      new Error('ไม่พบเวอร์ชันของใบแจ้งซ่อมสำหรับตรวจสอบการแก้ไขพร้อมกัน'),
      { code: 'RECORD_VERSION_MISSING' }
    )
    onRepairChanged?.({ type: 'sync_error', error: versionErr, workOrder, targetRepair: liveRepair })
    return { action: 'failed', record: null, error: versionErr }
  }

  const buildPatch = (current) => {
    const currentUpper = String(current.status || '').trim().toUpperCase()
    // CANCELLED is terminal: a stale work-order save must not resurrect it.
    if (currentUpper === 'PENDING' || currentUpper === 'REJECTED' || currentUpper === 'CANCELLED') {
      return null
    }
    const wasCompleted = currentUpper === 'COMPLETED'
    const rawTech = workOrder.Technicians !== undefined ? workOrder.Technicians : workOrder.Tech
    const techVal = String(rawTech || '').trim()
    const cleanedTech = ['-', '—', '--'].includes(techVal) ? '' : techVal
    // A-23: explicit empty ProblemCause must clear both dual keys + PROD meta;
    // omitted cause fields must preserve the linked repair cause.
    const hasCauseField = workOrder.ProblemCause != null || workOrder.problem_cause != null
    const causeVal = hasCauseField
      ? String(workOrder.ProblemCause ?? workOrder.problem_cause ?? '').trim()
      : ''
    // Read the durations from the PROD meta too: D1 has no duration columns, so
    // a completed repair keeps them only in the encoded problem description.
    const currentNorm = normalizeRepairRecord(current)

    const nextPatch = {}
    const durationMetaPatch = {}
    if (nextStatus && current.status !== nextStatus) {
      nextPatch.status = nextStatus
      const existingHist = parseStatusHistory(current)
      const updatedHist = appendStatusHistoryEntry(existingHist, nextStatus, {
        nowIso: new Date().toISOString(),
        techNames: cleanedTech || current.technician_name || '',
      })
      nextPatch.problem_description = encodeRepairProblemDescription(
        currentNorm.problem_description || current.problem_description || '',
        {
          Design: currentNorm.Design,
          KI: currentNorm.KI,
          roll_no: currentNorm.roll_no,
          priority: currentNorm.priority,
          repair_type: currentNorm.repair_type,
          problem_cause: hasCauseField ? causeVal : currentNorm.problem_cause,
          status_history: updatedHist,
          interruption_logs: currentNorm.interruption_logs,
          gross_duration_hours: currentNorm.gross_duration_hours,
          sunday_duration_hours: currentNorm.sunday_duration_hours,
          lost_duration_hours: currentNorm.lost_duration_hours,
          net_working_hours: currentNorm.net_working_hours,
        }
      )
    }
    if (rawTech !== undefined && !['-', '—', '--'].includes(techVal) && (current.technician_name || '') !== cleanedTech) {
      if (cleanedTech || nextStatus === 'WAITING_TECH') {
        nextPatch.technician_name = cleanedTech
      }
    }
    const rawDescForMeta = [
      current.problem_description,
      current.raw_problem_description,
      currentNorm.raw_problem_description,
    ].find((value) => typeof value === 'string' && value.includes('<!--PROD:')) || ''
    const storedMetaCause = rawDescForMeta
      ? normalizeRepairRecord({
          ...current,
          problem_cause: '',
          ProblemCause: '',
          problem_description: rawDescForMeta,
          raw_problem_description: rawDescForMeta,
        }).problem_cause
      : ''
    const causeChanged = hasCauseField && (
      currentNorm.problem_cause !== causeVal ||
      storedMetaCause !== causeVal
    )
    if (causeChanged) {
      nextPatch.problem_cause = causeVal
      if (!nextPatch.problem_description) {
        nextPatch.problem_description = encodeRepairProblemDescription(
          currentNorm.problem_description || current.problem_description || '',
          {
            ...buildRepairProblemDescriptionMeta(currentNorm),
            problem_cause: causeVal,
            status_history: parseStatusHistory(current),
          }
        )
      }
    }
    if (nextStatus === 'COMPLETED') {
      const endIso = workOrder.EndTimestamp || workOrder.DateEnd || new Date().toISOString()
      if (!current.completed_at) nextPatch.completed_at = endIso
      const compBy = workOrder.CompletedBy || workOrder.UpdatedBy || 'ช่างประจำกะ'
      if (!current.completed_by) nextPatch.completed_by = compBy
      if (workOrder.WorkingHoursDecimal != null) {
        const nextHours = parseFloat(workOrder.WorkingHoursDecimal) || 0
        if (currentNorm.net_working_hours !== nextHours) {
          durationMetaPatch.net_working_hours = nextHours
        }
      }
    } else if (
      wasCompleted &&
      nextStatus &&
      nextStatus !== 'COMPLETED' &&
      (current.completed_at ||
        current.completed_by ||
        currentNorm.gross_duration_hours != null ||
        currentNorm.net_working_hours != null)
    ) {
      nextPatch.completed_at = null
      nextPatch.completed_by = null
      durationMetaPatch.gross_duration_hours = null
      durationMetaPatch.sunday_duration_hours = null
      durationMetaPatch.lost_duration_hours = null
      durationMetaPatch.net_working_hours = null
    }

    if (Object.keys(durationMetaPatch).length > 0) {
      const sourceDesc = nextPatch.problem_description || currentNorm.problem_description || current.problem_description || ''
      const sourceHistory = parseStatusHistory(
        nextPatch.problem_description ? { problem_description: nextPatch.problem_description } : current
      )
      nextPatch.problem_description = encodeRepairProblemDescription(sourceDesc, {
        Design: currentNorm.Design,
        KI: currentNorm.KI,
        roll_no: currentNorm.roll_no,
        priority: currentNorm.priority,
        repair_type: currentNorm.repair_type,
        problem_cause: hasCauseField ? causeVal : currentNorm.problem_cause,
        status_history: sourceHistory,
        interruption_logs: currentNorm.interruption_logs,
        gross_duration_hours: currentNorm.gross_duration_hours,
        sunday_duration_hours: currentNorm.sunday_duration_hours,
        lost_duration_hours: currentNorm.lost_duration_hours,
        net_working_hours: currentNorm.net_working_hours,
        ...durationMetaPatch,
      })
    }
    return nextPatch
  }

  let patch = buildPatch(liveRepair)
  if (patch === null) return { action: 'noop', record: liveRepair }
  if (Object.keys(patch).length === 0) {
    return { action: 'noop', record: liveRepair }
  }

  let updated = null
  for (let attempt = 0; attempt < 2; attempt += 1) {
    patch.updated_at = new Date().toISOString()
    const expectedUpdatedAt = liveRepair.updated_at ?? null
    try {
      const res = await updateRepairRequest(
        targetId,
        patch,
        expectedUpdatedAt ? { expectedUpdatedAt } : undefined
      )
      updated = res?.data || null
      break
    } catch (err) {
      const canRetry =
        attempt === 0 &&
        err?.code === 'RECORD_CONFLICT' &&
        Boolean(expectedUpdatedAt) &&
        repairRequestApi &&
        typeof repairRequestApi.get === 'function'
      if (canRetry) {
        const fresh = await repairRequestApi.get(targetId).catch(() => null)
        if (fresh) {
          // BUG-079: a stale cross-device work-order snapshot must not re-apply
          // an older status (e.g. COMPLETED) over a live repair edited later
          // (e.g. reopened). Fail closed instead of retrying the stale patch.
          const freshMs = fresh.updated_at ? Date.parse(fresh.updated_at) : NaN
          const snapshotVersion = workOrder.updated_at ?? workOrder.UpdatedAt ?? null
          const snapshotMs = snapshotVersion ? Date.parse(snapshotVersion) : NaN
          if (Number.isFinite(freshMs) && Number.isFinite(snapshotMs) && freshMs > snapshotMs) {
            const staleErr = Object.assign(
              new Error('ใบแจ้งซ่อมถูกแก้ไขใหม่กว่าข้อมูลใบสั่งงาน กรุณาโหลดข้อมูลล่าสุดแล้วลองอีกครั้ง'),
              { code: 'STALE_SOURCE_SNAPSHOT' }
            )
            console.warn('[syncWorkOrderToRepairRequest] Stale work-order snapshot; failing closed:', staleErr)
            onRepairChanged?.({ type: 'sync_error', error: staleErr, workOrder, targetRepair: fresh })
            return { action: 'none', record: null, error: staleErr }
          }
          liveRepair = fresh
          const nextPatch = buildPatch(fresh)
          if (nextPatch === null) return { action: 'noop', record: fresh }
          patch = nextPatch
          if (Object.keys(patch).length === 0) return { action: 'noop', record: fresh }
          continue
        }
      }
      console.warn('[syncWorkOrderToRepairRequest] updateRepairRequest warning:', err)
      onRepairChanged?.({ type: 'sync_error', error: err, workOrder, targetRepair: liveRepair })
      return { action: 'failed', record: null, error: err }
    }
  }

  if (!updated) {
    onRepairChanged?.({ type: 'sync_error', error: new Error('Empty response'), workOrder, targetRepair: liveRepair })
    return { action: 'failed', record: null }
  }

  if (onRepairChanged) {
    onRepairChanged({
      type: 'update',
      record: updated,
      woSyncAction: 'none',
    })
  }

  return { action: 'updated', record: updated }
}

