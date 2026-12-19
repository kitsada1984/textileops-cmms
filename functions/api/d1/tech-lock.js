// functions/api/d1/tech-lock.js
// Cloudflare Pages Function: server-side technician lease/lock protocol for
// cross-device 1-tech-1-machine (BUG-081 v2). Uses the additive
// technician_locks table (migrations/0014_technician_locks.sql) plus live scans
// of active work orders and complex repair requests. SECURITY: authenticated
// Bearer token + live role/permission check; no raw SQL from input.

import {
  corsHeaders,
  jsonResponse,
  verifyAuthToken,
  getBearerToken,
  resolveLiveAuthUser,
} from '../_auth.js'
import { hasMenuWritePermission } from './stock-cas.js'

const MAX_HOLDER_ID_LENGTH = 200
const MAX_HOLDER_LABEL_LENGTH = 200
const MAX_HOLDER_ALIASES = 10
const MAX_TECH_NAME_LENGTH = 200
const MAX_TECHS = 50
const MAX_LEASE_ID_LENGTH = 200
const PENDING_LEASE_TTL_MS = 2 * 60 * 1000
const INTERRUPTION_LOCK_TTL_MS = 7 * 24 * 60 * 60 * 1000
const HOLDER_TYPES = new Set(['WORK_ORDER', 'REPAIR', 'INTERRUPTION'])
const TECH_LOCK_WRITE_MENUS = ['workorders', 'repair', 'technicians']

const FINISHED_COMPLETED_ALIASES = new Set([
  'COMPLETED',
  'เสร็จสิ้น',
  'ซ่อมเสร็จ',
  'แก้ไขสำเร็จ',
])
const FINISHED_CANCELLED_ALIASES = new Set([
  'CANCELLED',
  'ยกเลิก',
  'REJECTED',
  'ไม่อนุมัติ',
])

const UPSERT_PENDING_SQL = `INSERT INTO technician_locks
  (tech_key, tech_name, holder_type, holder_id, holder_label, lease_id, state, acquired_at, updated_at, expires_at)
  VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)
  ON CONFLICT(tech_key) DO NOTHING`

const COMMIT_SELF_UPDATE_SQL = `UPDATE technician_locks
  SET holder_type = ?, holder_id = ?, holder_label = ?, state = 'committed', expires_at = ?, updated_at = ?
  WHERE tech_key = ? AND lease_id = ? AND state = 'committed' AND holder_type = ? AND holder_id = ?`

export async function onRequestOptions(context) {
  return new Response(null, { status: 204, headers: corsHeaders(context?.request) })
}

/**
 * Trims the display name and derives a stable PK key by collapsing internal
 * whitespace and lowercasing.
 */
export function normalizeTechName(raw) {
  if (typeof raw !== 'string') return { error: 'tech name must be a string' }
  const name = raw.trim()
  if (!name) return { error: 'tech name is required' }
  if (name.length > MAX_TECH_NAME_LENGTH) {
    return { error: `tech name is too long (max ${MAX_TECH_NAME_LENGTH})` }
  }
  const key = name.replace(/\s+/g, ' ').toLowerCase()
  return { name, key }
}

export function normalizeTechList(raw, { required = true } = {}) {
  if (raw === undefined || raw === null) {
    if (required) return { error: 'techs is required' }
    return { value: null }
  }
  if (!Array.isArray(raw)) return { error: 'techs must be an array' }
  if (raw.length > MAX_TECHS) return { error: `too many techs (max ${MAX_TECHS})` }

  const value = []
  const seen = new Set()
  for (const item of raw) {
    const norm = normalizeTechName(item)
    if (norm.error) return { error: norm.error }
    if (seen.has(norm.key)) continue
    seen.add(norm.key)
    value.push(norm)
  }
  if (required && value.length === 0) {
    return { error: 'techs must include at least one technician' }
  }
  return { value }
}

export function parseTechLockBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'body must be a JSON object' }
  }

  const action = typeof body.action === 'string' ? body.action.trim().toLowerCase() : ''
  if (action !== 'claim' && action !== 'commit' && action !== 'release') {
    return { error: 'action must be "claim", "commit", or "release"' }
  }

  const holderType = typeof body.holderType === 'string' ? body.holderType.trim().toUpperCase() : ''
  if (!HOLDER_TYPES.has(holderType)) {
    return { error: 'holderType must be WORK_ORDER, REPAIR, or INTERRUPTION' }
  }

  const holderId = typeof body.holderId === 'string' ? body.holderId.trim() : ''
  if (!holderId) return { error: 'holderId is required' }
  if (holderId.length > MAX_HOLDER_ID_LENGTH) return { error: 'holderId is too long' }

  const holderAliases = []
  if (body.holderAliases !== undefined && body.holderAliases !== null) {
    if (!Array.isArray(body.holderAliases)) {
      return { error: 'holderAliases must be an array' }
    }
    if (body.holderAliases.length > MAX_HOLDER_ALIASES) {
      return { error: `too many holderAliases (max ${MAX_HOLDER_ALIASES})` }
    }
    const seenAliases = new Set()
    for (const rawAlias of body.holderAliases) {
      if (typeof rawAlias !== 'string') return { error: 'holderAlias must be a string' }
      const alias = rawAlias.trim()
      if (!alias) continue
      if (alias.length > MAX_HOLDER_ID_LENGTH) return { error: 'holderAlias is too long' }
      if (seenAliases.has(alias)) continue
      seenAliases.add(alias)
      holderAliases.push(alias)
    }
  }

  let holderLabel = null
  if (body.holderLabel !== undefined && body.holderLabel !== null) {
    if (typeof body.holderLabel !== 'string') {
      return { error: 'holderLabel must be a string' }
    }
    const trimmed = body.holderLabel.trim()
    // Long labels are truncated, not rejected: labels are display-only.
    if (trimmed) holderLabel = trimmed.slice(0, MAX_HOLDER_LABEL_LENGTH)
  }

  const techs = normalizeTechList(body.techs, { required: action !== 'release' })
  if (techs.error) return { error: techs.error }

  let leaseId = null
  if (action === 'commit') {
    if (typeof body.leaseId !== 'string' || !body.leaseId.trim()) {
      return { error: 'leaseId is required' }
    }
    const trimmedLease = body.leaseId.trim()
    if (trimmedLease.length > MAX_LEASE_ID_LENGTH) return { error: 'leaseId is too long' }
    leaseId = trimmedLease
  } else if (action === 'release' && body.leaseId !== undefined && body.leaseId !== null) {
    if (typeof body.leaseId !== 'string') return { error: 'leaseId must be a string' }
    const trimmedLease = body.leaseId.trim()
    if (trimmedLease.length > MAX_LEASE_ID_LENGTH) return { error: 'leaseId is too long' }
    leaseId = trimmedLease || null
  }

  return {
    value: { action, holderType, holderId, holderAliases, holderLabel, techs: techs.value, leaseId },
  }
}

export function canonicalizeTimelineStatus(status) {
  const raw = String(status || '').trim()
  const upper = raw.toUpperCase()
  if (FINISHED_CANCELLED_ALIASES.has(upper) || FINISHED_CANCELLED_ALIASES.has(raw)) {
    return upper === 'REJECTED' || raw === 'ไม่อนุมัติ' ? 'REJECTED' : 'CANCELLED'
  }
  if (FINISHED_COMPLETED_ALIASES.has(upper) || FINISHED_COMPLETED_ALIASES.has(raw)) {
    return 'COMPLETED'
  }
  if (upper === 'WAITING_TECH' || raw === 'รอช่าง') return 'WAITING_TECH'
  if (upper === 'WAIT_PARTS' || upper === 'WAITING_PARTS' || raw === 'รออะไหล่') return 'WAITING_PARTS'
  if (upper === 'WAITING_SUMMARY' || raw === 'รอสรุป') return 'WAITING_SUMMARY'
  if (upper === 'WAITING_DYE_TEST' || raw === 'รอเทส-ย้อม' || raw === 'รอเทสย้อม') return 'WAITING_DYE_TEST'
  if (upper === 'PENDING' || raw === 'รออนุมัติ' || raw === 'รอแก้ไข') return 'PENDING'
  if (upper === 'APPROVED' || raw === 'อนุมัติแล้ว') return 'APPROVED'
  return 'IN_PROGRESS'
}

export function isActiveWorkOrderStatus(status) {
  return canonicalizeTimelineStatus(status) === 'IN_PROGRESS'
}

export function isActiveRepairStatus(status) {
  const canonical = canonicalizeTimelineStatus(status)
  return canonical === 'IN_PROGRESS' || canonical === 'APPROVED'
}

/** Parses a comma-separated (or array) tech list into normalized keys. */
export function parseTechnicianKeys(raw) {
  if (raw === undefined || raw === null) return []
  const list = Array.isArray(raw) ? raw : [raw]
  return list
    .flatMap((item) => (typeof item === 'string' ? item.split(',') : []))
    .map((item) => item.trim().replace(/\s+/g, ' ').toLowerCase())
    .filter(Boolean)
}

export function resolveRepairType(row = {}) {
  let type = row.repair_type || row.repairType || ''
  if (!type) {
    const problem = String(row.problem_description || row.raw_problem_description || '')
    const match = problem.match(/<!--PROD:(\{[\s\S]*?\})-->/)
    if (match) {
      try {
        const parsed = JSON.parse(match[1])
        if (parsed && typeof parsed.repair_type === 'string') type = parsed.repair_type
      } catch {
        // Malformed legacy metadata: fall through to the approved_by hint.
      }
    }
  }
  if (!type && String(row.approved_by || '').includes('งานง่าย')) type = 'EASY'
  return String(type || '').trim().toUpperCase()
}

function isTruthyFlag(value) {
  if (value === true || value === 1) return true
  const text = String(value ?? '').trim().toLowerCase()
  return text === 'true' || text === '1'
}

function isDeletedRecord(record) {
  if (!record || typeof record !== 'object') return false
  if (isTruthyFlag(record.IsDeleted) || isTruthyFlag(record.is_deleted)) return true
  return Boolean(record.deleted_at || record.DeletedAt)
}

function workOrderTechKeys(row) {
  return parseTechnicianKeys(
    row?.Technicians ||
      row?.Technician ||
      row?.AssignedTech ||
      row?.Tech ||
      row?.technicians ||
      row?.tech ||
      ''
  )
}

function repairTechKeys(row) {
  return parseTechnicianKeys(row?.technician_name || row?.technician || '')
}

function parseCommentJson(raw) {
  if (!raw || typeof raw !== 'string') return null
  const text = raw.trim()
  if (!text.startsWith('{') || !text.endsWith('}')) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Mirrors src/modules/repair/repairLifecycle.js isWorkOrderLinkedToRepair so a
 * WO and its mirrored RR are treated as the same logical holder.
 */
export function isWorkOrderLinkedToRepair(wo, { reqNo = '', reqId = '' } = {}) {
  if (!wo) return false
  const reqNoUpper = String(reqNo || '').trim().toUpperCase()
  const reqIdStr = reqId != null ? String(reqId).trim() : ''
  if (!reqNoUpper && !reqIdStr) return false

  const directReqNo = String(wo.request_no ?? wo.req_no ?? wo.repair_request_no ?? '')
    .trim()
    .toUpperCase()
  if (reqNoUpper && directReqNo === reqNoUpper) return true
  const directReqId = wo.req_id ?? wo.repair_request_id ?? wo.linked_repair_id
  if (reqIdStr && directReqId != null && String(directReqId).trim() === reqIdStr) return true

  const woCode = String(wo.WO_ID || wo.Job_ID || wo.wo_id || '').trim().toUpperCase()
  if (reqNoUpper && (woCode === `WO-${reqNoUpper}` || woCode === reqNoUpper)) return true
  if (reqIdStr && woCode === `WO-${reqIdStr.toUpperCase()}`) return true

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
  if (reqNoUpper && new RegExp(`"request_no"\\s*:\\s*"${escapeRegExp(reqNoUpper)}"`, 'i').test(rawComment)) {
    return true
  }
  if (reqIdStr && new RegExp(`"req_id"\\s*:\\s*"?${escapeRegExp(reqIdStr)}(?=["\\s,}])`).test(rawComment)) {
    return true
  }
  return false
}

function addId(target, value) {
  if (value === undefined || value === null) return
  const text = String(value).trim()
  if (!text) return
  if (typeof target.add === 'function') {
    target.add(text)
  } else if (!target.includes(text)) {
    target.push(text)
  }
}

function workOrderRowIds(row) {
  const ids = []
  addId(ids, row?.id)
  addId(ids, row?.WO_ID)
  addId(ids, row?.wo_id)
  addId(ids, row?.Job_ID)
  addId(ids, row?.job_id)
  addId(ids, row?.['Job ID'])
  return ids
}

function repairRowIds(row) {
  const ids = []
  addId(ids, row?.id)
  addId(ids, row?._id)
  addId(ids, row?.request_no)
  return ids
}

function addWorkOrderRowIds(set, row) {
  for (const id of workOrderRowIds(row)) set.add(id)
}

function addRepairRowIds(set, row) {
  for (const id of repairRowIds(row)) set.add(id)
}

async function selectAll(db, sql, ...params) {
  const stmt = db.prepare(sql)
  const bound = params.length ? stmt.bind(...params) : stmt
  const res = await bound.all()
  if (Array.isArray(res)) return res
  return Array.isArray(res?.results) ? res.results : []
}

function placeholdersFor(count) {
  return Array.from({ length: count }, () => '?').join(', ')
}

async function selectLocksByKeys(db, keys) {
  if (!keys.length) return []
  return selectAll(
    db,
    `SELECT * FROM technician_locks WHERE tech_key IN (${placeholdersFor(keys.length)})`,
    ...keys
  )
}

function escapeLike(value) {
  return String(value ?? '').replace(/[\\%_]/g, (match) => `\\${match}`)
}

function buildHolderQuery({ holderType, holderId, techs = [] }) {
  // FH-8: never load the whole workorder/repair history. The SQL below is a
  // broad prefilter (holder ids + tech names + interruption-log comments); the
  // JS predicates in buildHolderContext/findLiveConflicts remain authoritative.
  const holder = String(holderId ?? '').trim()
  const holderPattern = `%${escapeLike(holder)}%`
  const techNames = []
  for (const tech of Array.isArray(techs) ? techs : []) {
    for (const value of [tech?.name, tech?.key]) {
      const name = String(value ?? '').trim()
      if (name && !techNames.includes(name)) techNames.push(name)
    }
  }
  const workConds = []
  const workBinds = []
  const repairConds = []
  const repairBinds = []

  if (holderType === 'WORK_ORDER') {
    workConds.push('id = ?', 'WO_ID = ?', 'Comment LIKE ?')
    workBinds.push(holder, holder, holderPattern)
  } else if (holderType === 'REPAIR') {
    workConds.push('WO_ID = ?', 'Comment LIKE ?')
    workBinds.push(`WO-${holder}`, holderPattern)
    repairConds.push('id = ?', 'request_no = ?')
    repairBinds.push(holder, holder)
  } else if (holderType === 'INTERRUPTION') {
    workConds.push('Comment LIKE ?')
    workBinds.push(holderPattern)
  }

  for (const name of techNames) {
    const pattern = `%${escapeLike(name)}%`
    workConds.push('Tech LIKE ?', 'Comment LIKE ?')
    workBinds.push(pattern, pattern)
    repairConds.push('technician_name LIKE ?', 'problem_description LIKE ?')
    repairBinds.push(pattern, pattern)
  }

  return {
    workSql: `SELECT * FROM workorders${workConds.length > 0 ? ` WHERE (${workConds.join(' OR ')})` : ''}`,
    workBinds,
    repairSql: `SELECT * FROM repair_requests${repairConds.length > 0 ? ` WHERE (${repairConds.join(' OR ')})` : ''}`,
    repairBinds,
  }
}

const FULL_HOLDER_ROWS_QUERY = {
  workSql: 'SELECT * FROM workorders',
  workBinds: [],
  repairSql: 'SELECT * FROM repair_requests',
  repairBinds: [],
}

export function buildHolderContext({ holderType, holderId, workOrders = [], repairRequests = [] }) {
  // Client-supplied holderAliases are untrusted: an alias resolving to a
  // different row must never become an ownership/exemption/release target.
  // Verified identifiers come only from the canonical row matched by holderId
  // (plus its linked WO/RR counterpart). Unsaved creates use only holderId.
  const aliasesByType = {
    WORK_ORDER: new Set(),
    REPAIR: new Set(),
    INTERRUPTION: new Set(),
  }
  const linkedWorkOrders = []
  const linkedRepairRequests = []

  if (holderType === 'INTERRUPTION') {
    addId(aliasesByType.INTERRUPTION, holderId)
    return {
      holderType,
      canonicalId: holderId,
      aliasesByType,
      row: null,
      workOrders,
      repairRequests,
      linkedWorkOrders,
      linkedRepairRequests,
    }
  }

  let matchedRow = null

  if (holderType === 'WORK_ORDER') {
    const candidates = workOrders.filter(
      (row) => !isDeletedRecord(row) && workOrderRowIds(row).includes(holderId)
    )
    matchedRow =
      candidates.find((row) => String(row.id ?? '').trim() === holderId) || candidates[0] || null
    if (matchedRow) {
      addWorkOrderRowIds(aliasesByType.WORK_ORDER, matchedRow)
      for (const rr of repairRequests) {
        if (isDeletedRecord(rr)) continue
        const linked = isWorkOrderLinkedToRepair(matchedRow, {
          reqNo: rr.request_no || '',
          reqId: rr.id ?? rr._id ?? '',
        })
        if (!linked) continue
        linkedRepairRequests.push(rr)
        addRepairRowIds(aliasesByType.REPAIR, rr)
      }
    }
  } else if (holderType === 'REPAIR') {
    const candidates = repairRequests.filter(
      (row) => !isDeletedRecord(row) && repairRowIds(row).includes(holderId)
    )
    matchedRow =
      candidates.find((row) => String(row.id ?? '').trim() === holderId) || candidates[0] || null
    if (matchedRow) {
      addRepairRowIds(aliasesByType.REPAIR, matchedRow)
      const rrCriteria = {
        reqNo: matchedRow.request_no || '',
        reqId: matchedRow.id ?? matchedRow._id ?? '',
      }
      for (const wo of workOrders) {
        if (isDeletedRecord(wo)) continue
        if (!isWorkOrderLinkedToRepair(wo, rrCriteria)) continue
        linkedWorkOrders.push(wo)
        addWorkOrderRowIds(aliasesByType.WORK_ORDER, wo)
      }
    }
  }

  let canonicalId = holderId
  if (matchedRow) {
    const rawId =
      holderType === 'WORK_ORDER'
        ? (matchedRow.id ?? matchedRow.WO_ID ?? holderId)
        : (matchedRow.id ?? matchedRow._id ?? matchedRow.request_no ?? holderId)
    if (rawId !== undefined && rawId !== null && String(rawId).trim()) {
      canonicalId = String(rawId).trim()
    }
  }
  addId(aliasesByType[holderType], canonicalId)

  return {
    holderType,
    canonicalId,
    aliasesByType,
    row: matchedRow,
    workOrders,
    repairRequests,
    linkedWorkOrders,
    linkedRepairRequests,
  }
}

async function fetchHolderRows(db, query) {
  const [workOrders, repairRequests] = await Promise.all([
    selectAll(db, query.workSql, ...query.workBinds),
    selectAll(db, query.repairSql, ...query.repairBinds),
  ])
  return { workOrders, repairRequests }
}

async function timedFetchHolderRows(db, query) {
  const startedAt = Date.now()
  const value = await fetchHolderRows(db, query)
  return { value, durationMs: Date.now() - startedAt }
}

async function resolveHolderContext(db, input, contextConfig = {}) {
  const { holderType, holderId } = input
  const mode =
    contextConfig.mode === 'prefilter' || contextConfig.mode === 'shadow'
      ? contextConfig.mode
      : 'legacy'
  const shadowRate = Number.isFinite(contextConfig.shadowRate) ? contextConfig.shadowRate : 0
  const sampled = mode === 'shadow' && Math.random() < shadowRate

  if (mode === 'legacy' || (mode === 'shadow' && !sampled)) {
    const rows = await fetchHolderRows(db, FULL_HOLDER_ROWS_QUERY)
    return buildHolderContext({ holderType, holderId, ...rows })
  }

  if (mode === 'prefilter') {
    const rows = await fetchHolderRows(db, buildHolderQuery(input))
    return buildHolderContext({ holderType, holderId, ...rows })
  }

  // Shadow compare: the full scan result stays authoritative; the prefilter is
  // executed only for telemetry. A failing prefilter must never fail the
  // request, while a failing full scan keeps the legacy failure behaviour.
  const [fullResult, fastResult] = await Promise.allSettled([
    timedFetchHolderRows(db, FULL_HOLDER_ROWS_QUERY),
    timedFetchHolderRows(db, buildHolderQuery(input)),
  ])

  if (fullResult.status === 'rejected') throw fullResult.reason
  const fullCtx = buildHolderContext({
    holderType,
    holderId,
    ...fullResult.value.value,
  })

  if (fastResult.status === 'rejected') {
    logShadowComparison({
      input,
      shadowRate,
      fullCtx,
      fastCtx: null,
      comparison: null,
      durations: { fullMs: fullResult.value.durationMs, prefilterMs: null },
      error: fastResult.reason,
    })
    return fullCtx
  }

  const fastCtx = buildHolderContext({
    holderType,
    holderId,
    ...fastResult.value.value,
  })
  const techKeys = Array.isArray(input.techs) ? input.techs.map((tech) => tech.key) : []
  const comparison = compareHolderContexts(fullCtx, fastCtx, techKeys)
  logShadowComparison({
    input,
    shadowRate,
    fullCtx,
    fastCtx,
    comparison,
    durations: {
      fullMs: fullResult.value.durationMs,
      prefilterMs: fastResult.value.durationMs,
    },
    error: null,
  })
  return fullCtx
}

function isLockOwnedByContext(row, ctx) {
  if (!row) return false
  const type = String(row.holder_type || '').trim().toUpperCase()
  const holderId = String(row.holder_id ?? '').trim()
  if (!type || !holderId) return false
  const set = ctx.aliasesByType[type]
  return Boolean(set && set.has(holderId))
}

function lockExpired(row, nowMs) {
  const state = String(row?.state ?? 'pending').trim().toLowerCase()
  const raw = row?.expires_at
  if (state === 'pending') {
    // A pending lease without a valid future expires_at is expired, never a
    // permanent blocker. It must be eligible for holder-active verification
    // and compare-and-delete.
    const text = String(raw ?? '').trim()
    if (!text) return true
    const timestamp = Date.parse(text)
    return !Number.isFinite(timestamp) || timestamp <= nowMs
  }
  if (!raw) return false
  const timestamp = Date.parse(String(raw))
  return Number.isFinite(timestamp) && timestamp <= nowMs
}

function lockConflictInfo(row) {
  return {
    holderType: String(row?.holder_type || '').trim().toUpperCase(),
    holderId: String(row?.holder_id ?? ''),
    holderLabel: row?.holder_label || null,
  }
}

function buildConflict(tech, holder) {
  return {
    tech,
    holderType: holder?.holderType ?? null,
    holderId: holder?.holderId ?? null,
    holderLabel: holder?.holderLabel ?? null,
  }
}

function workOrderHolderLabel(row) {
  const label = [row?.MC || row?.mc, row?.KI || row?.ki]
    .map((part) => String(part ?? '').trim())
    .filter(Boolean)
    .join(' ')
  return label || row?.WO_ID || row?.Job_ID || row?.id || null
}

function liveHolderInfo(row, holderType) {
  if (holderType === 'WORK_ORDER') {
    return {
      holderType: 'WORK_ORDER',
      holderId: String(row?.id ?? row?.WO_ID ?? row?.Job_ID ?? ''),
      holderLabel: workOrderHolderLabel(row),
    }
  }
  return {
    holderType: 'REPAIR',
    holderId: String(row?.id ?? row?.request_no ?? ''),
    holderLabel: row?.request_no || row?.cylinder_serial || row?.id || null,
  }
}

function rowMatchesContext(ctx, holderType, row) {
  const set = ctx.aliasesByType[holderType]
  if (!set || set.size === 0) return false
  const ids = holderType === 'WORK_ORDER' ? workOrderRowIds(row) : repairRowIds(row)
  return ids.some((id) => set.has(id))
}

function isActiveWorkOrderRow(row) {
  if (isDeletedRecord(row)) return false
  return isActiveWorkOrderStatus(row?.Status || row?.status || '')
}

function isActiveRepairRow(row) {
  if (isDeletedRecord(row)) return false
  if (resolveRepairType(row) === 'EASY') return false
  return isActiveRepairStatus(row?.status || row?.Status || '')
}

function parseInterruptionLogsFromRow(row) {
  if (!row || typeof row !== 'object') return []
  for (const candidate of [row.Interruption_Logs, row.interruption_logs, row.Lost_Time_Logs]) {
    if (Array.isArray(candidate)) return candidate
    if (typeof candidate === 'string' && candidate.trim().startsWith('[')) {
      try {
        const parsed = JSON.parse(candidate)
        if (Array.isArray(parsed)) return parsed
      } catch {
        // Malformed legacy metadata: fall through to the Comment formats.
      }
    }
  }
  const rawComment = typeof row.Comment === 'string' ? row.Comment.trim() : ''
  if (rawComment.startsWith('{')) {
    try {
      const parsed = JSON.parse(rawComment)
      if (Array.isArray(parsed?.interruption_logs)) return parsed.interruption_logs
    } catch {
      // Fall through to the HTML tag format.
    }
  }
  if (rawComment) {
    const match = rawComment.match(/<!--INTERRUPT_LOGS:(\[[\s\S]*?\])-->/)
    if (match) {
      try {
        const parsed = JSON.parse(match[1])
        if (Array.isArray(parsed)) return parsed
      } catch {
        // Ignore malformed tag.
      }
    }
  }
  return []
}

function isActiveTargetlessInterruptionLog(log) {
  if (!log || typeof log !== 'object') return false
  if (log.is_active === false || log.is_active === 0) return false
  if (log.end_time || log.EndTime) return false
  // INTERRUPTION locks only represent targetless interruptions; once the log
  // is linked to a WO/repair target, that target owns the technician locks.
  if (log.target_job_id || log.target_req_id) return false
  return true
}

// An active log outranks a terminal source status (a completion/cancel path may
// have written the status without closing the log). Bound that authority by the
// same 7-day TTL as a committed interruption lease so a truly orphaned legacy
// log cannot block a technician forever. An active source keeps the old
// indefinite authority; an undated terminal log stays stale as before.
function isInterruptionLogWithinLeaseTtl(log, { nowMs = Date.now(), sourceIsTerminal = false } = {}) {
  if (!sourceIsTerminal) return true
  const raw = log?.start_time || log?.created_at || log?.timestamp
  const startedAt = Date.parse(String(raw ?? ''))
  if (!Number.isFinite(startedAt)) return false
  return nowMs - startedAt <= INTERRUPTION_LOCK_TTL_MS
}

function interruptionLogHolderId(row, log) {
  const logId = String(log?.id ?? log?.interruptionLogId ?? '').trim()
  if (logId) return logId
  const sourceKey = String(
    row?.id ?? row?._id ?? row?.WO_ID ?? row?.Job_ID ?? row?.['Job ID'] ?? ''
  ).trim()
  const logKey = String(
    log?.start_time || log?.created_at || log?.timestamp || log?.task_name || 'log'
  ).trim()
  return sourceKey ? `${sourceKey}:${logKey}` : logKey
}

function interruptionLogMatchesHolderId(row, log, holderId) {
  const wanted = String(holderId ?? '').trim()
  if (!wanted) return false
  const logId = String(log?.id ?? log?.interruptionLogId ?? '').trim()
  if (logId && logId === wanted) return true
  return interruptionLogHolderId(row, log) === wanted
}

function hasActiveInterruptionLog(ctx, logId, techKey = null) {
  return ctx.workOrders.some((row) => {
    if (isDeletedRecord(row)) return false
    const status = canonicalizeTimelineStatus(row?.Status || row?.status || '')
    const sourceIsTerminal = status === 'COMPLETED' || status === 'CANCELLED' || status === 'REJECTED'
    return parseInterruptionLogsFromRow(row).some((log) => {
      if (!isActiveTargetlessInterruptionLog(log)) return false
      if (!isInterruptionLogWithinLeaseTtl(log, { sourceIsTerminal })) return false
      if (!interruptionLogMatchesHolderId(row, log, logId)) return false
      if (techKey === null) return true
      return parseTechnicianKeys(log.pulled_techs ?? log.technicians ?? '').includes(techKey)
    })
  })
}

function isInterruptionLogStillActive(ctx, logId, techKey) {
  return hasActiveInterruptionLog(ctx, logId, techKey)
}

// A source WORK_ORDER stopping its own targetless interruption takes over the
// log's INTERRUPTION lock for the returned technicians (the lease-less release
// is intentionally rejected while the log is still active).
function isActiveInterruptionLogOnContextWorkOrder(ctx, logId, techKey) {
  if (ctx.holderType !== 'WORK_ORDER' || !logId) return false
  return ctx.workOrders.some((row) => {
    if (!rowMatchesContext(ctx, 'WORK_ORDER', row)) return false
    if (isDeletedRecord(row)) return false
    const status = canonicalizeTimelineStatus(row?.Status || row?.status || '')
    if (status === 'COMPLETED' || status === 'CANCELLED' || status === 'REJECTED') return false
    return parseInterruptionLogsFromRow(row).some((log) => {
      if (!isActiveTargetlessInterruptionLog(log)) return false
      if (!isInterruptionLogWithinLeaseTtl(log)) return false
      if (!interruptionLogMatchesHolderId(row, log, logId)) return false
      return parseTechnicianKeys(log.pulled_techs ?? log.technicians ?? '').includes(techKey)
    })
  })
}

function isLockHolderStillActive(ctx, lockRow, techKey) {
  const holderType = String(lockRow?.holder_type || '').trim().toUpperCase()
  const holderId = String(lockRow?.holder_id ?? '').trim()
  if (!holderType || !holderId) return false

  if (holderType === 'INTERRUPTION') {
    // A pending INTERRUPTION lease may expire while its source log is still
    // active (failed commit); the active log remains authoritative until it is
    // closed or unlinked.
    return isInterruptionLogStillActive(ctx, holderId, techKey)
  }
  if (holderType === 'WORK_ORDER') {
    return ctx.workOrders.some(
      (row) =>
        !isDeletedRecord(row) &&
        workOrderRowIds(row).includes(holderId) &&
        isActiveWorkOrderStatus(row?.Status || row?.status || '') &&
        workOrderTechKeys(row).includes(techKey)
    )
  }
  if (holderType === 'REPAIR') {
    return ctx.repairRequests.some(
      (row) =>
        !isDeletedRecord(row) &&
        repairRowIds(row).includes(holderId) &&
        resolveRepairType(row) !== 'EASY' &&
        isActiveRepairStatus(row?.status || row?.Status || '') &&
        repairTechKeys(row).includes(techKey)
    )
  }
  return false
}

function findLiveConflicts(ctx, techKeys) {
  const conflicts = new Map()
  if (!techKeys.length) return conflicts
  const wanted = new Set(techKeys)

  for (const row of ctx.workOrders) {
    if (!isActiveWorkOrderRow(row)) continue
    if (rowMatchesContext(ctx, 'WORK_ORDER', row)) continue
    for (const key of workOrderTechKeys(row)) {
      if (!wanted.has(key) || conflicts.has(key)) continue
      conflicts.set(key, liveHolderInfo(row, 'WORK_ORDER'))
    }
  }

  for (const row of ctx.workOrders) {
    if (isDeletedRecord(row)) continue
    if (rowMatchesContext(ctx, 'WORK_ORDER', row)) continue
    const status = canonicalizeTimelineStatus(row?.Status || row?.status || '')
    const sourceIsTerminal = status === 'COMPLETED' || status === 'CANCELLED' || status === 'REJECTED'
    for (const log of parseInterruptionLogsFromRow(row)) {
      if (!isActiveTargetlessInterruptionLog(log)) continue
      if (!isInterruptionLogWithinLeaseTtl(log, { sourceIsTerminal })) continue
      const holderId = interruptionLogHolderId(row, log)
      if (!holderId) continue
      if (ctx.aliasesByType?.INTERRUPTION?.has(holderId)) continue
      for (const key of parseTechnicianKeys(log.pulled_techs ?? log.technicians ?? '')) {
        if (!wanted.has(key) || conflicts.has(key)) continue
        conflicts.set(key, { holderType: 'INTERRUPTION', holderId, holderLabel: holderId })
      }
    }
  }

  for (const row of ctx.repairRequests) {
    if (!isActiveRepairRow(row)) continue
    if (rowMatchesContext(ctx, 'REPAIR', row)) continue
    for (const key of repairTechKeys(row)) {
      if (!wanted.has(key) || conflicts.has(key)) continue
      conflicts.set(key, liveHolderInfo(row, 'REPAIR'))
    }
  }

  return conflicts
}

const DEFAULT_SHADOW_RATE = 0.05

export function resolveLockContextConfig(env = {}) {
  const rawMode = String(env?.TECH_LOCK_CONTEXT_MODE ?? '').trim().toLowerCase()
  const mode = rawMode === 'shadow' || rawMode === 'prefilter' ? rawMode : 'legacy'
  const rawRateText = env?.TECH_LOCK_SHADOW_RATE
  const rawRate =
    rawRateText === undefined || rawRateText === null || String(rawRateText).trim() === ''
      ? NaN
      : Number(rawRateText)
  const shadowRate = Number.isFinite(rawRate)
    ? Math.min(Math.max(rawRate, 0), 1)
    : DEFAULT_SHADOW_RATE
  return { mode, shadowRate }
}

function primaryRowId(row, holderType) {
  const raw =
    holderType === 'WORK_ORDER'
      ? (row?.id ?? row?.WO_ID ?? row?.Job_ID ?? row?.wo_id)
      : (row?.id ?? row?._id ?? row?.request_no ?? row?.Request_No)
  return String(raw ?? '').trim()
}

function primaryRowIdSet(rows, holderType) {
  const ids = new Set()
  for (const row of Array.isArray(rows) ? rows : []) {
    const id = primaryRowId(row, holderType)
    if (id) ids.add(id)
  }
  return ids
}

function setDifference(left, right) {
  return [...left].filter((value) => !right.has(value))
}

function capIds(values, max = 10) {
  return (Array.isArray(values) ? values : []).slice(0, max)
}

function conflictSignature(holder) {
  if (!holder) return null
  return {
    holderType: holder.holderType ?? null,
    holderId: holder.holderId ?? null,
  }
}

export function compareHolderContexts(fullCtx, fastCtx, techKeys = []) {
  const fullWorkIds = primaryRowIdSet(fullCtx?.workOrders, 'WORK_ORDER')
  const fastWorkIds = primaryRowIdSet(fastCtx?.workOrders, 'WORK_ORDER')
  const fullRepairIds = primaryRowIdSet(fullCtx?.repairRequests, 'REPAIR')
  const fastRepairIds = primaryRowIdSet(fastCtx?.repairRequests, 'REPAIR')

  const missingWorkOrders = setDifference(fullWorkIds, fastWorkIds)
  const extraWorkOrders = setDifference(fastWorkIds, fullWorkIds)
  const missingRepairRequests = setDifference(fullRepairIds, fastRepairIds)
  const extraRepairRequests = setDifference(fastRepairIds, fullRepairIds)

  const aliasDiffs = {}
  for (const holderType of ['WORK_ORDER', 'REPAIR', 'INTERRUPTION']) {
    const fullSet = fullCtx?.aliasesByType?.[holderType] ?? new Set()
    const fastSet = fastCtx?.aliasesByType?.[holderType] ?? new Set()
    const missing = setDifference(fullSet, fastSet)
    const extra = setDifference(fastSet, fullSet)
    if (missing.length > 0 || extra.length > 0) {
      aliasDiffs[holderType] = { missing, extra }
    }
  }

  const linkedWorkOrderDiff = {
    missing: setDifference(
      primaryRowIdSet(fullCtx?.linkedWorkOrders, 'WORK_ORDER'),
      primaryRowIdSet(fastCtx?.linkedWorkOrders, 'WORK_ORDER')
    ),
    extra: setDifference(
      primaryRowIdSet(fastCtx?.linkedWorkOrders, 'WORK_ORDER'),
      primaryRowIdSet(fullCtx?.linkedWorkOrders, 'WORK_ORDER')
    ),
  }
  const linkedRepairRequestDiff = {
    missing: setDifference(
      primaryRowIdSet(fullCtx?.linkedRepairRequests, 'REPAIR'),
      primaryRowIdSet(fastCtx?.linkedRepairRequests, 'REPAIR')
    ),
    extra: setDifference(
      primaryRowIdSet(fastCtx?.linkedRepairRequests, 'REPAIR'),
      primaryRowIdSet(fullCtx?.linkedRepairRequests, 'REPAIR')
    ),
  }

  const fullConflicts = findLiveConflicts(fullCtx, techKeys)
  const fastConflicts = findLiveConflicts(fastCtx, techKeys)
  const conflictDiffs = []
  techKeys.forEach((techKey, index) => {
    const fullHolder = conflictSignature(fullConflicts.get(techKey))
    const fastHolder = conflictSignature(fastConflicts.get(techKey))
    const fullSignature = fullHolder ? `${fullHolder.holderType}:${fullHolder.holderId}` : ''
    const fastSignature = fastHolder ? `${fastHolder.holderType}:${fastHolder.holderId}` : ''
    if (fullSignature !== fastSignature) {
      conflictDiffs.push({ techIndex: index, full: fullHolder, fast: fastHolder })
    }
  })

  const canonicalDiff =
    String(fullCtx?.canonicalId ?? '') !== String(fastCtx?.canonicalId ?? '')
  const decisionDiff = Boolean(
    canonicalDiff ||
      Object.keys(aliasDiffs).length > 0 ||
      linkedWorkOrderDiff.missing.length > 0 ||
      linkedWorkOrderDiff.extra.length > 0 ||
      linkedRepairRequestDiff.missing.length > 0 ||
      linkedRepairRequestDiff.extra.length > 0 ||
      conflictDiffs.length > 0
  )

  return {
    decisionDiff,
    canonicalDiff,
    missingWorkOrders,
    extraWorkOrders,
    missingRepairRequests,
    extraRepairRequests,
    aliasDiffs,
    linkedWorkOrderDiff,
    linkedRepairRequestDiff,
    conflictDiffs,
  }
}

function logShadowComparison({ input, shadowRate, fullCtx, fastCtx, comparison, durations, error }) {
  const outcome = error ? 'prefilter_error' : comparison?.decisionDiff ? 'diff' : 'match'
  const payload = {
    evt: 'tech_lock_shadow',
    action: String(input?.action || ''),
    holderType: String(input?.holderType || ''),
    sampleRate: shadowRate,
    techCount: Array.isArray(input?.techs) ? input.techs.length : 0,
    outcome,
    decisionDiff: Boolean(comparison?.decisionDiff),
    counts: {
      fullWorkOrders: Array.isArray(fullCtx?.workOrders) ? fullCtx.workOrders.length : 0,
      fullRepairRequests: Array.isArray(fullCtx?.repairRequests) ? fullCtx.repairRequests.length : 0,
      prefilterWorkOrders: Array.isArray(fastCtx?.workOrders) ? fastCtx.workOrders.length : 0,
      prefilterRepairRequests: Array.isArray(fastCtx?.repairRequests)
        ? fastCtx.repairRequests.length
        : 0,
    },
    durations: {
      fullMs: durations?.fullMs ?? null,
      prefilterMs: durations?.prefilterMs ?? null,
    },
  }

  if (comparison) {
    payload.missing = {
      workOrders: capIds(comparison.missingWorkOrders),
      repairRequests: capIds(comparison.missingRepairRequests),
    }
    payload.extra = {
      workOrders: capIds(comparison.extraWorkOrders),
      repairRequests: capIds(comparison.extraRepairRequests),
    }
    if (comparison.decisionDiff) {
      const aliasDiffs = {}
      for (const [holderType, diff] of Object.entries(comparison.aliasDiffs ?? {})) {
        aliasDiffs[holderType] = {
          missing: capIds(diff.missing),
          extra: capIds(diff.extra),
        }
      }
      payload.details = {
        canonicalDiff: comparison.canonicalDiff,
        aliasDiffs,
        linkedWorkOrderDiff: {
          missing: capIds(comparison.linkedWorkOrderDiff.missing),
          extra: capIds(comparison.linkedWorkOrderDiff.extra),
        },
        linkedRepairRequestDiff: {
          missing: capIds(comparison.linkedRepairRequestDiff.missing),
          extra: capIds(comparison.linkedRepairRequestDiff.extra),
        },
        conflictDiffs: comparison.conflictDiffs.slice(0, 10),
      }
    }
  }
  if (error) payload.error = String(error?.message || error).slice(0, 200)

  const line = JSON.stringify(payload)
  if (outcome === 'match') {
    console.log(line)
  } else {
    console.warn(line)
  }
}

function newLeaseId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `${Date.now()}_${Math.random().toString(36).slice(2, 12)}`
}

function changedCount(result) {
  if (!result) return null
  const raw = result?.meta?.changes ?? result?.changes
  if (raw === undefined || raw === null) return null
  const count = Number(raw)
  return Number.isFinite(count) ? count : null
}

async function cleanupLease(db, leaseId) {
  try {
    await db.prepare('DELETE FROM technician_locks WHERE lease_id = ?').bind(leaseId).run()
  } catch (rollbackErr) {
    console.warn('Technician lock rollback warning:', rollbackErr?.message)
  }
}

async function rollbackCommitLease(db, leaseId, techKeys) {
  if (!techKeys.length) return
  try {
    await db
      .prepare(
        `DELETE FROM technician_locks WHERE lease_id = ? AND tech_key IN (${placeholdersFor(techKeys.length)})`
      )
      .bind(leaseId, ...techKeys)
      .run()
  } catch (rollbackErr) {
    console.warn('Technician lock commit rollback warning:', rollbackErr?.message)
  }
}

async function readLeaseLostConflicts(db, techs) {
  const keys = techs.map((tech) => tech.key)
  const rows = await selectLocksByKeys(db, keys)
  const byKey = new Map(rows.map((row) => [String(row.tech_key), row]))
  return techs.map((tech) => {
    const row = byKey.get(tech.key)
    return buildConflict(tech.name, row ? lockConflictInfo(row) : null)
  })
}

async function handleClaim(db, input, jr, contextConfig) {
  const ctx = await resolveHolderContext(db, input, contextConfig)
  const nowMs = Date.now()
  const now = new Date(nowMs).toISOString()
  const leaseId = newLeaseId()
  const expiresAt = new Date(nowMs + PENDING_LEASE_TTL_MS).toISOString()
  const { holderLabel, techs } = input
  const holderType = ctx.holderType
  const canonicalId = ctx.canonicalId
  const keys = techs.map((tech) => tech.key)

  const existingRows = await selectLocksByKeys(db, keys)
  const existingByKey = new Map(existingRows.map((row) => [String(row.tech_key), row]))

  const conflictsByKey = new Map()
  const staleDeletes = []
  const toClaim = []
  const alreadyOwned = []
  const pendingOwned = []

  for (const tech of techs) {
    const row = existingByKey.get(tech.key)
    if (!row) {
      toClaim.push(tech)
      continue
    }
    if (isLockOwnedByContext(row, ctx)) {
      if (lockExpired(row, nowMs)) {
        staleDeletes.push({ techKey: tech.key, leaseId: row.lease_id })
        toClaim.push(tech)
      } else if (String(row.state ?? 'pending').trim().toLowerCase() === 'pending') {
        // Leave an unexpired own pending lock unchanged when there is nothing
        // else to claim (the response carries no new lease, so callers do not
        // attempt a commit whose lease id could never match this row).
        pendingOwned.push({ tech, row })
        alreadyOwned.push(tech.name)
      } else {
        alreadyOwned.push(tech.name)
      }
      continue
    }

    const state = String(row.state ?? 'pending').trim().toLowerCase()
    const expired = lockExpired(row, nowMs)
    const isInterruptionRow = String(row.holder_type || '').trim().toUpperCase() === 'INTERRUPTION'
    const interruptionLogId = String(row.holder_id ?? '').trim()
    if (
      (state === 'committed' || expired) &&
      isInterruptionRow &&
      isActiveInterruptionLogOnContextWorkOrder(ctx, interruptionLogId, tech.key)
    ) {
      staleDeletes.push({ techKey: tech.key, leaseId: row.lease_id })
      toClaim.push(tech)
      continue
    }
    if (state === 'pending' && !expired) {
      conflictsByKey.set(tech.key, lockConflictInfo(row))
      continue
    }
    if (isLockHolderStillActive(ctx, row, tech.key)) {
      conflictsByKey.set(tech.key, lockConflictInfo(row))
      continue
    }
    staleDeletes.push({ techKey: tech.key, leaseId: row.lease_id })
    toClaim.push(tech)
  }

  const liveKeys = techs.filter((tech) => !conflictsByKey.has(tech.key)).map((tech) => tech.key)
  const liveConflicts = findLiveConflicts(ctx, liveKeys)
  for (const tech of techs) {
    if (!conflictsByKey.has(tech.key) && liveConflicts.has(tech.key)) {
      conflictsByKey.set(tech.key, liveConflicts.get(tech.key))
    }
  }

  const preConflicts = techs
    .map((tech) => {
      const holder = conflictsByKey.get(tech.key)
      return holder ? buildConflict(tech.name, holder) : null
    })
    .filter(Boolean)
  if (preConflicts.length > 0) {
    return jr({ data: null, error: 'TECH_BUSY', conflicts: preConflicts }, 409)
  }

  const retainedPendingOwned = []
  const pendingLeaseIds = new Set(
    pendingOwned.map(({ row }) => String(row.lease_id ?? '')).filter(Boolean)
  )
  const shouldRenewPendingOwned =
    pendingOwned.length > 0 && (toClaim.length > 0 || pendingLeaseIds.size > 1)
  if (shouldRenewPendingOwned) {
    // Mixed batch or distinct pending leases: renew the same holder's unexpired
    // pending rows under this request's single lease so one commit can confirm
    // every claimed tech.
    const renewedNames = new Set()
    for (const { tech, row } of pendingOwned) {
      staleDeletes.push({ techKey: tech.key, leaseId: row.lease_id })
      toClaim.push(tech)
      renewedNames.add(tech.name)
    }
    for (let i = alreadyOwned.length - 1; i >= 0; i -= 1) {
      if (renewedNames.has(alreadyOwned[i])) alreadyOwned.splice(i, 1)
    }
  } else if (pendingOwned.length > 0) {
    retainedPendingOwned.push(...pendingOwned)
  }

  // Compare-and-delete only the exact stale/expired rows we inspected.
  for (const stale of staleDeletes) {
    await db
      .prepare('DELETE FROM technician_locks WHERE tech_key = ? AND lease_id = ?')
      .bind(stale.techKey, stale.leaseId ?? null)
      .run()
  }

  for (const tech of toClaim) {
    await db
      .prepare(UPSERT_PENDING_SQL)
      .bind(
        tech.key,
        tech.name,
        holderType,
        canonicalId,
        holderLabel,
        leaseId,
        now,
        now,
        expiresAt
      )
      .run()
  }

  let postConflicts = []
  if (toClaim.length > 0) {
    const verifiedKeys = toClaim.map((tech) => tech.key)
    const verifiedRows = await selectLocksByKeys(db, verifiedKeys)
    const verifiedByKey = new Map(verifiedRows.map((row) => [String(row.tech_key), row]))
    const failed = []
    for (const tech of toClaim) {
      const row = verifiedByKey.get(tech.key)
      const verified =
        row &&
        String(row.lease_id ?? '') === String(leaseId) &&
        isLockOwnedByContext(row, ctx) &&
        String(row.state ?? 'pending').trim().toLowerCase() === 'pending'
      if (!verified) failed.push({ tech, row: row || null })
    }
    if (failed.length > 0) {
      await cleanupLease(db, leaseId)
      postConflicts = failed.map(({ tech, row }) =>
        buildConflict(tech.name, row ? lockConflictInfo(row) : null)
      )
    }
  }

  if (postConflicts.length > 0) {
    return jr({ data: null, error: 'TECH_BUSY', conflicts: postConflicts }, 409)
  }

  const toClaimKeys = new Set(toClaim.map((tech) => tech.key))
  const newlyClaimed = techs.filter((tech) => toClaimKeys.has(tech.key)).map((tech) => tech.name)
  let responseLeaseId = leaseId
  let responseExpiresAt = expiresAt
  if (retainedPendingOwned.length > 0) {
    // Return the existing pending lease so the caller's commit matches the row
    // (and a duplicate-ID retry can release the exact stale lease by id).
    const existingLeaseId = String(retainedPendingOwned[0].row.lease_id ?? '')
    if (existingLeaseId) {
      responseLeaseId = existingLeaseId
      responseExpiresAt = retainedPendingOwned[0].row.expires_at || null
    } else {
      responseLeaseId = null
      responseExpiresAt = null
    }
  }

  return jr(
    {
      data: {
        ok: true,
        claimed: techs.map((tech) => tech.name),
        newlyClaimed,
        alreadyOwned,
        leaseId: responseLeaseId,
        expiresAt: responseExpiresAt,
      },
      error: null,
    },
    200
  )
}

async function handleCommit(db, input, jr, contextConfig) {
  const ctx = await resolveHolderContext(db, input, contextConfig)
  const nowMs = Date.now()
  const now = new Date(nowMs).toISOString()
  const { holderLabel, techs, leaseId } = input
  const holderType = ctx.holderType
  const canonicalId = ctx.canonicalId
  const keys = techs.map((tech) => tech.key)

  const existingRows = await selectLocksByKeys(db, keys)
  const existingByKey = new Map(existingRows.map((row) => [String(row.tech_key), row]))

  const conflicts = []
  const verified = []
  for (const tech of techs) {
    const row = existingByKey.get(tech.key)
    const owned = Boolean(row && isLockOwnedByContext(row, ctx))
    const state = String(row?.state ?? '').trim().toLowerCase()
    const leaseMatches = Boolean(row && String(row.lease_id ?? '') === String(leaseId))
    const committedSelf = owned && state === 'committed'
    const pendingExpired = owned && state !== 'committed' && lockExpired(row, nowMs)
    if (!row || !owned || (!leaseMatches && !committedSelf) || pendingExpired) {
      conflicts.push(buildConflict(tech.name, row ? lockConflictInfo(row) : null))
      continue
    }
    verified.push({ tech, row })
  }

  if (conflicts.length > 0) {
    return jr({ data: null, error: 'LEASE_LOST', conflicts }, 409)
  }

  const expiresAt =
    holderType === 'INTERRUPTION'
      ? new Date(nowMs + INTERRUPTION_LOCK_TTL_MS).toISOString()
      : null

  const leasePendingRows = verified.filter(
    ({ row }) => String(row.state ?? '').trim().toLowerCase() !== 'committed'
  )
  const committedSelfRows = verified.filter(
    ({ row }) => String(row.state ?? '').trim().toLowerCase() === 'committed'
  )
  // Roll back only pending lease-owned rows this commit transitioned (or
  // would have transitioned). Pre-existing committed self rows (even with the
  // same lease) and other leases are never deleted.
  const rollbackKeys = leasePendingRows.map(({ tech }) => tech.key)

  if (leasePendingRows.length > 0) {
    const leasedKeys = rollbackKeys
    const sql = `UPDATE technician_locks
      SET holder_type = ?, holder_id = ?, holder_label = COALESCE(?, holder_label), state = 'committed', expires_at = ?, updated_at = ?
      WHERE lease_id = ? AND tech_key IN (${placeholdersFor(leasedKeys.length)})`
    const result = await db
      .prepare(sql)
      .bind(
        holderType,
        canonicalId,
        holderLabel,
        expiresAt,
        now,
        leaseId,
        ...leasedKeys
      )
      .run()
    if (changedCount(result) !== leasedKeys.length) {
      await rollbackCommitLease(db, leaseId, rollbackKeys)
      const lostConflicts = await readLeaseLostConflicts(db, techs)
      return jr({ data: null, error: 'LEASE_LOST', conflicts: lostConflicts }, 409)
    }
  }

  for (const { tech, row } of committedSelfRows) {
    const label = holderLabel !== null ? holderLabel : (row.holder_label ?? null)
    const result = await db
      .prepare(COMMIT_SELF_UPDATE_SQL)
      .bind(
        holderType,
        canonicalId,
        label,
        expiresAt,
        now,
        tech.key,
        row.lease_id,
        row.holder_type,
        row.holder_id
      )
      .run()
    if (changedCount(result) === 0) {
      await rollbackCommitLease(db, leaseId, rollbackKeys)
      const lostConflicts = await readLeaseLostConflicts(db, techs)
      return jr({ data: null, error: 'LEASE_LOST', conflicts: lostConflicts }, 409)
    }
  }

  const committed = verified.map(({ tech }) => tech.name)
  return jr({ data: { ok: true, committed, leaseId }, error: null }, 200)
}

async function handleRelease(db, input, jr, contextConfig) {
  const ctx = await resolveHolderContext(db, input, contextConfig)
  const { techs, leaseId } = input
  // An active targetless interruption log's committed lock is only releasable
  // by its lease holder; lease-less cleanup is allowed only after the log is
  // closed/deleted so any editor cannot unlock an active interruption.
  if (!leaseId && ctx.holderType === 'INTERRUPTION') {
    const holderId = String(ctx.canonicalId || input.holderId || '').trim()
    if (holderId && hasActiveInterruptionLog(ctx, holderId)) {
      return jr({ data: null, error: 'LEASE_REQUIRED' }, 409)
    }
  }
  const techKeys = techs === null ? null : techs.map((tech) => tech.key)

  let techClause = ''
  if (techKeys !== null) {
    if (techKeys.length === 0) {
      techClause = ' AND 1 = 0'
    } else {
      techClause = ` AND tech_key IN (${placeholdersFor(techKeys.length)})`
    }
  }

  let released = 0
  for (const [holderType, aliasSet] of Object.entries(ctx.aliasesByType)) {
    if (!aliasSet || aliasSet.size === 0) continue
    const ids = [...aliasSet]
    const idPlaceholders = placeholdersFor(ids.length)
    if (leaseId) {
      const sql = `DELETE FROM technician_locks WHERE holder_type = ? AND holder_id IN (${idPlaceholders}) AND lease_id = ?${techClause}`
      const binds = [holderType, ...ids, leaseId]
      if (techKeys !== null && techKeys.length > 0) binds.push(...techKeys)
      const result = await db.prepare(sql).bind(...binds).run()
      released += changedCount(result) ?? 0
    } else {
      const sql = `DELETE FROM technician_locks WHERE holder_type = ? AND holder_id IN (${idPlaceholders}) AND state = 'committed'${techClause}`
      const binds = [holderType, ...ids]
      if (techKeys !== null && techKeys.length > 0) binds.push(...techKeys)
      const result = await db.prepare(sql).bind(...binds).run()
      released += changedCount(result) ?? 0
    }
  }

  return jr({ data: { ok: true, released }, error: null }, 200)
}

function isMissingTechLockTable(err) {
  const message = String(err?.message || err || '')
  return /no such table.*technician_locks/i.test(message)
}

export async function onRequestPost(context) {
  const { request, env } = context
  const db = env?.DB || env?.textileops_db
  const jr = (data, status) => jsonResponse(data, status, request)

  if (!db) {
    return jr({ data: null, error: 'D1 Database binding (DB) not configured' }, 500)
  }

  let body
  try {
    body = await request.json()
  } catch (err) {
    return jr({ data: null, error: 'Invalid JSON body: ' + err.message }, 400)
  }

  const auth = await resolveLiveAuthUser(db, await verifyAuthToken(env, getBearerToken(request)))
  if (!auth || auth._inactive) {
    return jr({ data: null, error: 'Unauthorized: missing, invalid, or inactive token' }, 401)
  }
  if (auth.role === 'viewer') {
    return jr(
      { data: null, error: 'ไม่อนุญาต: บัญชีผู้ใช้นี้มีสิทธิ์ดูข้อมูลเท่านั้น (View Only)' },
      403
    )
  }
  if (!hasMenuWritePermission(auth, TECH_LOCK_WRITE_MENUS)) {
    return jr(
      {
        data: null,
        error: 'ไม่อนุญาต: ต้องมีสิทธิ์เพิ่มหรือแก้ไขในเมนูใบสั่งงาน / งานซ่อม / ช่างเทคนิค',
      },
      403
    )
  }

  const parsed = parseTechLockBody(body)
  if (parsed.error) {
    return jr({ data: null, error: parsed.error }, 400)
  }
  // INTERRUPTION locks can be held for 7 days and are not backed by a live
  // work-order row scan, so a technicians-only editor must not create them.
  if (
    parsed.value.holderType === 'INTERRUPTION' &&
    !hasMenuWritePermission(auth, ['workorders', 'repair'])
  ) {
    return jr(
      {
        data: null,
        error: 'ไม่อนุญาต: การจองช่างงานแทรกต้องมีสิทธิ์เพิ่มหรือแก้ไขในเมนูใบสั่งงานหรือซ่อม',
      },
      403
    )
  }

  const contextConfig = resolveLockContextConfig(env)
  try {
    if (parsed.value.action === 'claim') {
      return await handleClaim(db, parsed.value, jr, contextConfig)
    }
    if (parsed.value.action === 'commit') {
      return await handleCommit(db, parsed.value, jr, contextConfig)
    }
    return await handleRelease(db, parsed.value, jr, contextConfig)
  } catch (err) {
    if (isMissingTechLockTable(err)) {
      return jr({ data: null, error: 'TECH_LOCK_TABLE_MISSING' }, 503)
    }
    return jr({ data: null, error: err?.message || 'Technician lock request failed' }, 500)
  }
}
