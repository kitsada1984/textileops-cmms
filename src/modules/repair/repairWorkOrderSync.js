/**
 * src/modules/repair/repairWorkOrderSync.js
 * Builds the work-order row that is auto-created when a repair request is
 * completed. Only real `workorders` columns may be used: unknown column names
 * are silently stripped by the schema-retry loop, which previously left the
 * synced work orders without WO_ID / technician / dates.
 */

import { isMissingRowErrorStrict } from '../../utils/inventory'

/** Column names that really exist in the workorders table (D1 + Supabase). */
export const WORKORDER_COLUMNS = new Set([
  'id', 'WO_ID', 'MC', 'KI', 'Problem', 'Priority', 'Status', 'Tech', 'Requester',
  'ApprovedBy', 'StartTime', 'EndTime', 'Duration', 'Comment', 'Images', 'Design',
  'BOM', 'DateStart', 'DateEnd', 'Detail', 'JobType', 'Result_Raw', 'Result_Set',
  'Result_Dye', 'Result_Fix', 'LastUpdated', 'created_at', 'updated_at', 'ProblemCause',
])

const priorityMap = { 'ด่วนที่สุด': 'HIGH', 'ด่วน': 'MEDIUM' }

/**
 * @param {object} args
 * @param {string} args.woId            Work-order number (e.g. WO-RR202609-0057)
 * @param {object} args.record          Repair request (normalized)
 * @param {string} args.techName        Technician / completed_by
 * @param {string} args.startIso        ISO start (approved_at or created_at)
 * @param {string} args.endIso          ISO end (completed_at)
 * @param {number} args.durationHours   Net working hours
 * @param {string} [args.detail]        Repair solution text
 * @param {string} [args.woStatus]      Synced WO status (default COMPLETED;
 *                                      WAITING_DYE_TEST keeps it pending)
 * @param {object} [args.extraComment]  Extra JSON stored in Comment (durations, parts…)
 */
export function buildRepairWorkOrderPayload({
  woId,
  record = {},
  techName = '',
  startIso,
  endIso,
  durationHours,
  detail = '',
  woStatus = 'COMPLETED',
  extraComment = {},
}) {
  const priority = record.priority || 'ปกติ'
  const design = record.Design || record.design || ''
  const machine = record.machine_mc || ''
  const reqNo = record.request_no || ''

  const payload = {
    WO_ID: woId,
    MC: machine,
    KI: record.KI !== undefined && record.KI !== null ? String(record.KI) : '',
    Design: design,
    Problem: record.problem_description || '',
    Detail: detail || 'ซ่อมแซมและแก้ไขตามมาตรฐาน',
    Priority: priorityMap[priority] || 'LOW',
    JobType: 'REPAIR',
    Tech: techName,
    Requester: record.reported_by || '',
    ApprovedBy: record.approved_by || '',
    DateStart: startIso,
    DateEnd: endIso,
    StartTime: startIso,
    EndTime: endIso,
    Duration: durationHours,
    Status: woStatus,
    ProblemCause: record.problem_cause || record.ProblemCause || '',
    LastUpdated: new Date().toISOString(),
    Comment: JSON.stringify({
      ...extraComment,
      synced_from_repair: true,
      request_no: reqNo,
      req_id: record.id,
      roll_no: record.roll_no || record.RollNo || '',
      title: design ? `ซ่อมเครื่อง ${machine} (ลาย ${design})` : `งานแจ้งซ่อม ${reqNo} (เครื่อง ${machine})`,
      parts_used: record.parts_used || '',
      working_duration_hours: durationHours,
    }),
  }

  const unknown = Object.keys(payload).filter((k) => !WORKORDER_COLUMNS.has(k))
  if (unknown.length > 0) {
    throw new Error(`Repair→WO sync payload has unknown column(s): ${unknown.join(', ')}`)
  }
  return payload
}

/**
 * Normalizes a decoded work-order log list into an array.
 *
 * `WorkOrderAPI.get()` decodes a plain-text `<!--DAILY_LOGS:…-->` comment into
 * `DailyLogs` as a JSON **string** (see `decodeWorkOrderFromDb`), while live
 * rows/adapters may already expose an array. Builders that only accepted
 * `Array.isArray` silently dropped the decoded string and rebuilt `Comment`
 * without it, erasing the logs. Anything that is not an array or a JSON array
 * string yields `null` so each caller can pick its own empty fallback.
 *
 * @param {unknown} value Array, JSON array string, or anything else
 * @returns {Array|null}
 */
export function parseLogsArray(value) {
  if (Array.isArray(value)) return value
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed.startsWith('[')) return null
  try {
    const parsed = JSON.parse(trimmed)
    return Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

/** Hours between two ISO timestamps, rounded to 2 decimals (min 0.25), or 0 for missing/invalid input. */
export function durationHoursBetween(startIso, endIso) {
  if (!startIso || !endIso) return 0
  const startMs = new Date(startIso).getTime()
  const endMs = new Date(endIso).getTime()
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return 0
  const diffMs = Math.max(0, endMs - startMs)
  return Math.max(0.25, Math.round((diffMs / (1000 * 60 * 60)) * 100) / 100)
}

/**
 * Resolves the target row id used by `get`/`updateCas`/`update`.
 * @returns {string|null}
 */
function resolveSyncedWoTargetId(matchedWo) {
  if (!matchedWo) return null
  return matchedWo.id || matchedWo._id || matchedWo.WO_ID || null
}

/**
 * Builds a tagged live-read error. `SYNC_WO_MISSING` keeps the existing
 * fail-closed (never resurrect) contract; `SYNC_WO_READ_FAILED` marks a
 * transient read failure (5xx/offline) that the caller recovers as a skipped
 * sync. The original error rides along as `cause` for diagnostics.
 */
function createLiveReadError(code, message, cause) {
  return Object.assign(new Error(message), { code, cause })
}

/**
 * Reads the live row immediately before the write. Without `get` (legacy/local
 * mocks) the caller's snapshot is the best available source. A falsy read means
 * the row is gone: throw so the caller can warn and skip, never rebuild from
 * the snapshot (that would resurrect a deleted synced work order). Any other
 * read rejection (5xx/offline) is tagged `SYNC_WO_READ_FAILED` so the caller
 * can treat it as a skipped sync instead of failing the whole flow.
 */
async function readLiveWorkOrder(workOrderApi, woTargetId, matchedWo) {
  if (typeof workOrderApi?.get !== 'function') return matchedWo
  let liveWo
  try {
    liveWo = await workOrderApi.get(woTargetId)
  } catch (err) {
    if (isMissingRowErrorStrict(err)) {
      throw createLiveReadError('SYNC_WO_MISSING', 'ไม่พบใบสั่งงานที่เชื่อมโยง', err)
    }
    throw createLiveReadError(
      'SYNC_WO_READ_FAILED',
      'อ่านข้อมูลใบสั่งงานที่เชื่อมโยงไม่สำเร็จ กรุณาตรวจสอบการเชื่อมต่อแล้วลองใหม่',
      err
    )
  }
  if (!liveWo) throw createLiveReadError('SYNC_WO_MISSING', 'ไม่พบใบสั่งงานที่เชื่อมโยง')
  return liveWo
}

/**
 * Writes a repair-synced work order against the *live* row.
 *
 * The `Comment` column is the single carrier for daily/interruption logs,
 * status history and other meta, so a payload built from a `list()` snapshot
 * silently erases anything another device appended after that snapshot. This
 * writer therefore re-reads the row with `get()` immediately before building
 * the payload, CASes with the live `updated_at`, and retries once from a fresh
 * read when another writer won the race. A failed/missing live read writes
 * nothing (fail closed): a deleted synced WO is never resurrected.
 *
 * Legacy clients/rows without `get()` or `updated_at` keep the absolute
 * `update` path (accepted A4).
 *
 * @param {object} args
 * @param {object} args.workOrderApi Work-order client (`get`/`updateCas`/`update`)
 * @param {object} args.matchedWo     Row found by the caller's `list()` snapshot
 * @param {(liveWo: object) => object} args.buildPayload Payload builder fed the live row
 * @param {number} [args.attempts=2]  Total write attempts (one retry on conflict)
 * @returns {Promise<object|null>} The written row, or null when there is no target
 */
export async function writeSyncedWorkOrder({ workOrderApi, matchedWo, buildPayload, attempts = 2 } = {}) {
  const woTargetId = resolveSyncedWoTargetId(matchedWo)
  if (!woTargetId || typeof buildPayload !== 'function') return null

  const maxAttempts = Math.max(1, Number(attempts) || 1)
  let liveWo = await readLiveWorkOrder(workOrderApi, woTargetId, matchedWo)

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const payload = buildPayload(liveWo)
    if (typeof workOrderApi?.updateCas === 'function' && liveWo?.updated_at) {
      try {
        return await workOrderApi.updateCas(woTargetId, payload, { expectedUpdatedAt: liveWo.updated_at })
      } catch (err) {
        if (err?.code !== 'RECORD_CONFLICT') throw err
        if (attempt >= maxAttempts - 1 || typeof workOrderApi?.get !== 'function') throw err
        liveWo = await readLiveWorkOrder(workOrderApi, woTargetId, liveWo)
        continue
      }
    }
    if (typeof workOrderApi?.update === 'function') {
      console.warn(`[writeSyncedWorkOrder] Work order ${woTargetId} has no updated_at; writing absolutely (no CAS).`)
      return await workOrderApi.update(woTargetId, payload)
    }
    return payload
  }
  return null
}
