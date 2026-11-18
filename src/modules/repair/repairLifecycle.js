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
import { normalizeRepairRecord } from './repairNormalizer'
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
  'interruption_logs',
  'gross_duration_hours',
  'sunday_duration_hours',
  'lost_duration_hours',
  'net_working_hours',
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
export function sanitizeRepairRequestPayload(payload) {
  if (!payload || typeof payload !== 'object') return {}
  const sanitized = {}
  for (const [key, value] of Object.entries(payload)) {
    if (REPAIR_REQUEST_COLUMNS.has(key)) {
      sanitized[key] = value
    }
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

/**
 * Step 1: Create a new Repair Request.
 * @param {object} rawPayload Payload containing machine, cylinder, problem, priority, etc.
 * @param {object} options Optional parameters: { cylinder, skipNotification }
 * @returns {Promise<{ ok: boolean, data: object }>}
 */
export async function createRepairRequest(rawPayload, options = {}) {
  const { cylinder = null, skipNotification = false } = options
  const isEasy = rawPayload.repair_type === 'EASY' || rawPayload.status === 'APPROVED'

  const { data: insertedData, effectivePayload } = await runWithSchemaRetry(rawPayload, (payload) =>
    db.from('repair_requests').insert(payload).select().single()
  )

  const normalized = normalizeRepairRecord({
    ...(insertedData || {}),
    repair_type: rawPayload.repair_type || (isEasy ? 'EASY' : 'COMPLEX'),
    Design: rawPayload.Design || insertedData?.Design,
    KI: rawPayload.KI || insertedData?.KI,
    roll_no: rawPayload.roll_no || insertedData?.roll_no,
    machine_mc: cylinder?.NewMC || rawPayload.machine_mc || insertedData?.machine_mc,
    cylinder_serial: rawPayload.cylinder_serial || cylinder?.Serial_NOW || insertedData?.cylinder_serial,
    technician_name: isEasy ? (rawPayload.technician_name || insertedData?.technician_name) : insertedData?.technician_name,
    status: isEasy ? 'APPROVED' : (insertedData?.status || 'PENDING'),
    approved_by: isEasy ? (rawPayload.approved_by || 'ผู้แจ้งซ่อม (งานง่าย)') : insertedData?.approved_by,
  })

  if (!skipNotification) {
    // Non-blocking notification dispatch
    dispatchNewRepairNotification(normalized, cylinder, isEasy).catch((err) => {
      console.warn('[RepairLifecycle] Notification dispatch warning:', err)
    })
  }

  return { ok: true, data: normalized, effectivePayload }
}

/**
 * Step 2: Approve or Reject a Repair Request.
 * @param {string|number} id Repair request ID
 * @param {object} approvalPayload { status, technician_name, approval_notes, approved_by, approved_at }
 * @param {object} options Optional parameters: { skipNotification }
 * @returns {Promise<{ ok: boolean, data: object }>}
 */
export async function approveRepairRequest(id, approvalPayload, options = {}) {
  const { skipNotification = false } = options
  const status = approvalPayload.status || 'APPROVED'

  const payload = {
    status,
    technician_name: String(approvalPayload.technician_name || '').trim(),
    approval_notes: String(approvalPayload.approval_notes || '').trim(),
    approved_at: approvalPayload.approved_at || new Date().toISOString(),
    approved_by: String(approvalPayload.approved_by || 'Supervisor').trim(),
  }

  const isReqNo = typeof id === 'string' && /^RR\d|^REQ-/i.test(id)
  const idField = isReqNo ? 'request_no' : 'id'

  const { data: updatedData } = await runWithSchemaRetry(payload, (p) => {
    const q = db.from('repair_requests').update(p).eq(idField, id).select()
    return typeof q.maybeSingle === 'function' ? q.maybeSingle() : q.single()
  })

  const normalized = normalizeRepairRecord({
    ...(updatedData || {}),
    ...payload,
  })

  if (!skipNotification && status === 'APPROVED') {
    dispatchTechnicianAssignedNotification(normalized).catch((err) => {
      console.warn('[RepairLifecycle] Technician notify warning:', err)
    })
  }

  return { ok: true, data: normalized }
}

/**
 * Step 3: Complete a Repair Request.
 * @param {string|number} id Repair request ID
 * @param {object} completionPayload Complete form data including duration, parts used, repair details
 * @param {object} options Optional parameters: { skipNotification }
 * @returns {Promise<{ ok: boolean, data: object }>}
 */
export async function completeRepairRequest(id, completionPayload, options = {}) {
  const { skipNotification = false } = options
  const nowIso = completionPayload.completed_at || new Date().toISOString()

  const payload = {
    status: 'COMPLETED',
    repair_details: String(completionPayload.repair_details || '').trim(),
    parts_used: completionPayload.parts_used || '',
    completed_at: nowIso,
    completed_by: String(completionPayload.completed_by || '').trim(),
    interruption_logs: completionPayload.interruption_logs || [],
    gross_duration_hours: completionPayload.gross_duration_hours ?? null,
    sunday_duration_hours: completionPayload.sunday_duration_hours ?? null,
    lost_duration_hours: completionPayload.lost_duration_hours ?? null,
    net_working_hours: completionPayload.net_working_hours ?? null,
    ...(completionPayload.machine_mc ? { machine_mc: completionPayload.machine_mc } : {}),
    ...(completionPayload.cylinder_serial ? { cylinder_serial: completionPayload.cylinder_serial } : {}),
  }

  const isReqNo = typeof id === 'string' && /^RR\d|^REQ-/i.test(id)
  const idField = isReqNo ? 'request_no' : 'id'

  const { data: updatedData } = await runWithSchemaRetry(payload, (p) => {
    const q = db.from('repair_requests').update(p).eq(idField, id).select()
    return typeof q.maybeSingle === 'function' ? q.maybeSingle() : q.single()
  })

  const normalized = normalizeRepairRecord({
    ...(updatedData || {}),
    ...payload,
  })

  if (!skipNotification) {
    dispatchRepairCompletedNotification(normalized).catch((err) => {
      console.warn('[RepairLifecycle] Completion notify warning:', err)
    })
  }

  return { ok: true, data: normalized }
}

/**
 * General update for admin / table view (RepairRequests page).
 * @param {string|number} id Repair request ID
 * @param {object} updatePayload Update fields
 * @returns {Promise<{ ok: boolean, data: object }>}
 */
export async function updateRepairRequest(id, updatePayload) {
  const cleanPayload = sanitizeRepairRequestPayload(updatePayload)
  delete cleanPayload.id

  const { data: updatedData } = await runWithSchemaRetry(cleanPayload, (p) =>
    db.from('repair_requests').update(p).eq('id', id).select().single()
  )

  const normalized = normalizeRepairRecord({
    ...(updatedData || {}),
    ...updatePayload,
  })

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

/**
 * Checks if a work order is linked to a given repair request (by request_no or req_id).
 * Matches against WO_ID, Job_ID, and Comment/Problem metadata.
 */
export function isWorkOrderLinkedToRepair(wo, { reqNo = '', reqId = '' } = {}) {
  if (!wo) return false
  const reqNoUpper = String(reqNo || '').trim().toUpperCase()
  const reqIdStr = String(reqId || '').trim()
  if (!reqNoUpper && !reqIdStr) return false

  const woId = String(wo.WO_ID || wo.Job_ID || wo.wo_id || wo.id || '').trim().toUpperCase()
  if (reqNoUpper && (woId === `WO-${reqNoUpper}` || woId === reqNoUpper)) return true
  if (reqIdStr && (woId === `WO-${reqIdStr}` || woId === reqIdStr)) return true

  const commentMeta = parseCommentJson(wo.Comment) || parseCommentJson(wo.Problem)
  if (commentMeta) {
    const metaReqNo = String(commentMeta.request_no || '').trim().toUpperCase()
    const metaReqId = commentMeta.req_id !== undefined && commentMeta.req_id !== null ? String(commentMeta.req_id).trim() : ''
    if (reqNoUpper && metaReqNo === reqNoUpper) return true
    if (reqIdStr && metaReqId === reqIdStr) return true
  }

  const rawComment = String(wo.Comment || '')
  if (rawComment.includes('synced_from_repair')) {
    if (reqNoUpper && rawComment.toUpperCase().includes(reqNoUpper)) return true
    if (reqIdStr && rawComment.includes(`"req_id":${reqIdStr}`)) return true
  }

  return false
}

/**
 * Deletes a repair request and cascades deletion to any corresponding
 * work orders that were auto-created/synced in the workorders table.
 *
 * @param {string|number} id Repair request ID
 * @param {object} options
 * @param {object} [options.targetRecord] Pre-fetched repair record (optional)
 * @param {object} [options.workOrderApi] WorkOrderAPI client (injected or default)
 * @param {object} [options.repairRequestApi] RepairRequestAPI client (injected or default)
 * @returns {Promise<{ ok: boolean, deletedRepairId: string|number, deletedRequestNo: string, deletedWorkOrderIds: Array<string|number> }>}
 */
export async function deleteRepairRequestCascade(id, {
  targetRecord = null,
  workOrderApi = WorkOrderAPI,
  repairRequestApi = RepairRequestAPI,
} = {}) {
  // 1. Resolve repair record details to discover request_no and numeric id
  let record = targetRecord
  if (!record && repairRequestApi && typeof repairRequestApi.getById === 'function') {
    record = await repairRequestApi.getById(id).catch(() => null)
  }
  if (!record && repairRequestApi && typeof repairRequestApi.list === 'function') {
    const all = await repairRequestApi.list().catch(() => [])
    record = (Array.isArray(all) ? all : []).find((r) => r && (r.id === id || r._id === id))
  }

  const reqNo = record?.request_no || ''
  const reqId = record?.id ?? id ?? ''

  // 2. Search and cascade delete any synced work orders in workorders table
  const deletedWorkOrderIds = []
  if (workOrderApi && typeof workOrderApi.list === 'function') {
    const allWOs = await workOrderApi.list().catch(() => [])
    const matchingWOs = (Array.isArray(allWOs) ? allWOs : []).filter((wo) =>
      isWorkOrderLinkedToRepair(wo, { reqNo, reqId })
    )

    for (const wo of matchingWOs) {
      const woTargetId = wo.id || wo._id || wo.WO_ID
      if (woTargetId && typeof workOrderApi.delete === 'function') {
        try {
          await workOrderApi.delete(woTargetId)
          deletedWorkOrderIds.push(woTargetId)
        } catch (woDelErr) {
          console.warn('[deleteRepairRequestCascade] Work order deletion warning:', woDelErr)
        }
      }
    }
  }

  // 3. Delete the repair request record itself
  if (repairRequestApi && typeof repairRequestApi.delete === 'function') {
    await repairRequestApi.delete(id)
  }

  return {
    ok: true,
    deletedRepairId: id,
    deletedRequestNo: reqNo,
    deletedWorkOrderIds,
  }
}
