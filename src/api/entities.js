import { createEntityClient } from './supabaseClient'
import { db, getActiveDbProvider } from './dbClient'
import { getAuthToken } from './d1Client'
import { hasTechnicianNameSeparator } from '../utils/technicianName'
import { toNumber, buildStockTxnRecord, isMissingRowErrorStrict } from '../utils/inventory'
import initialCenterChecks from '../data/initialCenterChecks.json'
import initialNeedleSets from '../data/initialNeedleSets.json'
import { getSystemConfig, saveSystemConfig, saveSystemConfigVersioned, deleteSystemConfig } from '../modules/systemConfig'
import { resolveNeedleImageSource, resolveNeedleSetMachine, resolveNeedleSetGrade, resolveNeedleSetDates, resolveNeedleSetPlace, resolveNeedleLogHead, resolveNeedleLogMeta, resolveNeedleLogStock } from './needleNormalize'
import { resolveSlaStart, buildDirectHoursSla, buildEmptySla, resolveSlaNetHours, buildDurationSla, buildWaitingTechSla, isJobWaitingTech } from './slaPerformance'
import {
  encodeStatusHistoryIntoWorkOrderComment,
  encodeInterruptionLogsIntoWorkOrderComment,
  encodeDailyLogsIntoWorkOrderComment,
  encodeWoMetaIntoWorkOrderComment,
  parseStatusHistory,
  parseInterruptionLogs,
  parseWoMeta,
  extractDailyLogsFromTag,
  stripStatusHistTag,
  stripInterruptionLogsTag,
  stripDailyLogsTag,
  stripWoMetaTag,
  isCompletedStatusValue,
  isCancelledStatusValue,
} from '../modules/repair/statusHistory'

export const DEFAULT_TECHS = []

function shouldFallbackSpareTableError(error) {
  if (!error) return false
  if (error.status === 404 || error.code === '42P01' || error.code === 'PGRST205') return true
  const msg = String(error.message || '')
  return /no such table|does not exist|relation .* not found|could not find the table|failed to parse url/i.test(msg)
}

function buildSpareRequestClaimConflictError() {
  return Object.assign(
    new Error('ใบเบิกนี้ถูกแก้ไขหรือลบโดยผู้ใช้อื่น กรุณาโหลดใหม่แล้วลองอีกครั้ง'),
    { code: 'SPARE_REQUEST_CLAIM_CONFLICT' }
  )
}

function isAuthOrPermError(err) {
  if (!err) return false
  if (err.status === 401 || err.status === 403) return true
  const code = String(err.code || '').trim().toUpperCase()
  if (['401', '403', '42501', 'PGRST301', 'PGRST302', '28P01'].includes(code)) return true
  const msg = String(err.message || err || '')
  return /unauthorized|forbidden|401|403|permission denied|row[- ]level security|invalid jwt|jwt\b.*(expired|invalid)|ไม่อนุญาต|view only/i.test(msg)
}

function shouldPropagateListError(error) {
  if (!error) return false
  if (shouldFallbackSpareTableError(error)) return false
  if (isAuthOrPermError(error)) return true
  const status = Number(error.status ?? error.statusCode)
  return Number.isFinite(status) && status >= 500
}

function isMissingSchemaOrTableError(err) {
  if (!err) return false
  if (err.status === 404 || err.code === '42P01' || err.code === 'PGRST205') return true
  const msg = String(err.message || err || '')
  return /no such table|does not exist|relation .* not found|could not find|no such column|has no column|failed to parse url/i.test(msg)
}

/* Narrower than `isMissingSchemaOrTableError`: only a genuinely absent table
 * (or an unconfigured local deployment) may downgrade a CAS save to the
 * absolute local fallback. A missing *column* must be stripped by the CAS
 * retry, never used as a reason to drop the `updated_at` guard. */
function isMissingTableOnlyError(err) {
  if (!err) return false
  if (err.status === 404 || err.code === '42P01' || err.code === 'PGRST205') return true
  const msg = String(err.message || err || '')
  return /no such table|does not exist|relation .* not found|could not find the table|failed to parse url/i.test(msg)
}

function assertCloudMutationResult(res, { allowSchemaFallback = false } = {}) {
  const err = res?.error
  if (!err) return true
  const msg = String(err.message || err || 'Database operation failed')
  if (isAuthOrPermError(err)) throw new Error(msg)
  if (allowSchemaFallback && isMissingSchemaOrTableError(err)) return false
  throw new Error(msg)
}

function rethrowUnlessSchemaFallback(err, allowSchemaFallback = true) {
  if (!err) return
  if (isAuthOrPermError(err)) throw err
  if (allowSchemaFallback && isMissingSchemaOrTableError(err)) return
  throw err
}

async function syncEntityListRows({ client, recordsList, getKey }) {
  const existingList = await client.list()
  const existingByKey = new Map()
  for (const row of Array.isArray(existingList) ? existingList : []) {
    const key = getKey(row)
    if (key) existingByKey.set(key, row)
  }

  const retainedKeys = new Set()
  for (const item of Array.isArray(recordsList) ? recordsList : []) {
    const key = getKey(item)
    if (key && existingByKey.has(key)) {
      const prev = existingByKey.get(key)
      const prevKey = getKey(prev)
      retainedKeys.add(prevKey)
      await client.update(prevKey, item)
    } else {
      await client.create(item)
    }
  }

  for (const row of Array.isArray(existingList) ? existingList : []) {
    const key = getKey(row)
    if (key && !retainedKeys.has(key)) {
      await client.delete(key)
    }
  }
}

export const MachineAPI         = createEntityClient('machines')
export const CylinderAPI        = createEntityClient('cylinders')

/**
 * Helper to identify internal system storage records in workorders table.
 * System records (Technicians, Center Checks, Needle Conditions, etc.) operate in the background and must NEVER be visible in user-facing UI.
 */
export function isSystemWorkOrder(item = {}) {
  if (!item) return false
  const mc = String(item.MC || item.Mc || item.machine_mc || '').trim()
  const woId = String(item.Job_ID || item['Job ID'] || item.WO_ID || item.WONumber || item.doc_no || item.id || '').trim()
  const problem = String(item.Problem || item.problem || '').trim()
  return (
    mc === '__SYSTEM__' ||
    woId.startsWith('SYS_') ||
    woId === 'SYS_TECHNICIANS' ||
    woId === 'SYS_CENTER_CHECKS' ||
    woId === 'SYS_NEEDLE_CONDITIONS' ||
    problem === '__SYS_CONFIG__'
  )
}

const rawWorkOrderClient = createEntityClient('workorders')

function buildWoMetaFromItem(item = {}, existingComment = '') {
  const existingMeta = parseWoMeta({ Comment: existingComment }) || {}
  const isCompleted = isCompletedStatusValue(item.Status)
  const isCancelled = isCancelledStatusValue(item.Status)
  const next = { ...existingMeta }
  const cancellationReason = resolveCancellationReason(item, isCancelled)

  const roll = item.RollNo ?? item.roll_no
  if (roll !== undefined) {
    if (roll !== null && String(roll).trim() !== '') next.roll_no = String(roll).trim()
    else delete next.roll_no
  }

  const createdBy = item.CreatedBy ?? item.created_by ?? item.Requester
  if (createdBy !== undefined) {
    if (createdBy !== null && String(createdBy).trim() !== '') next.created_by = String(createdBy).trim()
    else delete next.created_by
  }

  // BUG-043: a CANCELLED row never carries completion/duration meta (a stale
  // edit may still have spread them onto the item); keep only its reason.
  const isReopenedClear = isCancelled || item.CompletedBy === '' || (!isCompleted && !isCancelled && item.WorkingDurationText === '')
  if (isReopenedClear) {
    delete next.completed_by
    delete next.working_duration_text
    delete next.working_hours_decimal
    delete next.gross_hours
    delete next.off_shift_hours
    delete next.sunday_hours
    delete next.lost_hours
    // Cancelling a COMPLETED row clears its completion but still owns the
    // reason; only an item without a reason drops the stored one (a CANCELLED
    // row keeps an existing reason when the field is omitted from the item).
    if (cancellationReason) next.cancellation_reason = cancellationReason
    else if (!isCancelled) delete next.cancellation_reason
  } else {
    if (item.CompletedBy) next.completed_by = String(item.CompletedBy).trim()
    if (item.WorkingDurationText) next.working_duration_text = String(item.WorkingDurationText)
    if (typeof item.WorkingHoursDecimal === 'number' && Number.isFinite(item.WorkingHoursDecimal)) {
      next.working_hours_decimal = item.WorkingHoursDecimal
    }
    if (typeof item.GrossDurationHours === 'number' && Number.isFinite(item.GrossDurationHours)) {
      next.gross_hours = item.GrossDurationHours
    }
    if (typeof item.OffShiftDurationHours === 'number' && Number.isFinite(item.OffShiftDurationHours)) {
      next.off_shift_hours = item.OffShiftDurationHours
    }
    if (typeof item.SundayDurationHours === 'number' && Number.isFinite(item.SundayDurationHours)) {
      next.sunday_hours = item.SundayDurationHours
    }
    if (typeof item.LostDurationHours === 'number' && Number.isFinite(item.LostDurationHours)) {
      next.lost_hours = item.LostDurationHours
    }
    if (cancellationReason) next.cancellation_reason = cancellationReason
    else if (!isCancelled && item.Status !== undefined) {
      delete next.cancellation_reason
    }
  }

  return next
}

// A cancellation reason is persisted inside the WO_META tag (the column is
// stripped from every write), so the same trimmed value must be resolved by
// both the normal and the reopened-clear branches above.
function resolveCancellationReason(item, isCancelled) {
  if (!isCancelled) return ''
  return String(item.CancellationReason || '').trim()
}

function parseDailyLogsArray(raw) {
  if (Array.isArray(raw)) return raw
  if (typeof raw === 'string' && raw.trim()) {
    try {
      let parsed = JSON.parse(raw)
      if (typeof parsed === 'string') parsed = JSON.parse(parsed)
      return Array.isArray(parsed) ? parsed : null
    } catch {
      return null
    }
  }
  return null
}

// An explicit empty daily-log array is a delete tombstone. `DailyLogs` is
// stripped on write, so the comment must carry the empty state itself or the
// stale column would resurrect the deleted logs on the next reload.
function encodeEmptyDailyLogsTombstone(comment) {
  const str = typeof comment === 'string' ? comment : ''
  if (str.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(str)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return JSON.stringify({ ...parsed, daily_logs: [] })
      }
    } catch {}
  }
  const baseText = stripDailyLogsTag(str)
  return baseText ? `${baseText}\n<!--DAILY_LOGS:[]-->` : '<!--DAILY_LOGS:[]-->'
}

const WORK_ORDER_UI_ONLY_FIELDS = new Set([
  'Job_ID',
  'Technicians',
  'StartDate',
  'StartTimestamp',
  'EndDate',
  'EndTimestamp',
  'WorkingDurationText',
  'WorkingHoursDecimal',
  'GrossDurationHours',
  'GrossDurationText',
  'OffShiftDurationHours',
  'OffShiftDurationText',
  'SundayDurationHours',
  'SundayDurationText',
  'LostDurationHours',
  'LostDurationText',
  'CompletedBy',
  'RollNo',
  'roll_no',
  'CreatedBy',
  'CancellationReason',
  'Details',
  'details',
  'IsDeleted',
  'DailyLogs',
  'daily_logs',
  'dailyLogs',
  '_rawRepairCommentMeta',
  '_originalComment',
  '_prevStatus',
  'statusTouched',
  '_appliedItemsMeta',
])

function stripWorkOrderUiFields(payload = {}) {
  const next = {}
  for (const [key, value] of Object.entries(payload)) {
    if (!WORK_ORDER_UI_ONLY_FIELDS.has(key)) next[key] = value
  }
  return next
}

export function encodeWorkOrderForDb(item = {}) {
  if (!item || typeof item !== 'object') return item
  const { StatusHistory, status_history, Interruption_Logs, interruption_logs, ...rest } = item
  const history = Array.isArray(StatusHistory) ? StatusHistory : (Array.isArray(status_history) ? status_history : null)
  const rawLogs = Array.isArray(Interruption_Logs)
    ? Interruption_Logs
    : (Array.isArray(interruption_logs) ? interruption_logs : null)
  const hasDailyLogsField = item.DailyLogs !== undefined || item.daily_logs !== undefined || item.dailyLogs !== undefined
  const dailyLogsArr = hasDailyLogsField
    ? parseDailyLogsArray(item.DailyLogs ?? item.daily_logs ?? item.dailyLogs)
    : null

  let encodedComment = rest.Comment ?? rest.Detail ?? ''
  let commentModified = false
  if (history && history.length > 0) {
    encodedComment = encodeStatusHistoryIntoWorkOrderComment(encodedComment, history)
    commentModified = true
  }
  if (rawLogs !== null) {
    encodedComment = encodeInterruptionLogsIntoWorkOrderComment(encodedComment, rawLogs)
    commentModified = true
  }
  if (dailyLogsArr !== null) {
    const nextWithDaily = encodeDailyLogsIntoWorkOrderComment(encodedComment, dailyLogsArr)
    if (nextWithDaily !== encodedComment) {
      encodedComment = nextWithDaily
      commentModified = true
    }
  }
  if (Array.isArray(dailyLogsArr) && dailyLogsArr.length === 0) {
    const nextWithTombstone = encodeEmptyDailyLogsTombstone(encodedComment)
    if (nextWithTombstone !== encodedComment) {
      encodedComment = nextWithTombstone
      commentModified = true
    }
  }

  const woMeta = buildWoMetaFromItem(item, encodedComment)
  const hadExistingWoMeta = Boolean(parseWoMeta({ Comment: encodedComment }))
  if (Object.keys(woMeta).length > 0 || hadExistingWoMeta) {
    const nextWithMeta = encodeWoMetaIntoWorkOrderComment(encodedComment, woMeta)
    if (nextWithMeta !== encodedComment) {
      encodedComment = nextWithMeta
      commentModified = true
    }
  }

  if (!commentModified) {
    return stripWorkOrderUiFields({
      ...rest,
      ...(rest.WO_ID || !rest.Job_ID ? {} : { WO_ID: rest.Job_ID }),
    })
  }
  return {
    ...stripWorkOrderUiFields({
      ...rest,
      ...(rest.WO_ID || !rest.Job_ID ? {} : { WO_ID: rest.Job_ID }),
    }),
    ...(encodedComment !== undefined ? { Comment: encodedComment } : {}),
  }
}

export function decodeWorkOrderFromDb(row = {}) {
  if (!row || typeof row !== 'object') return row
  const history = parseStatusHistory(row)
  const interruptionLogs = parseInterruptionLogs(row)
  const woMeta = parseWoMeta(row)
  const rawComment = row.Comment
  // Always try the tag first: a brace-leading comment that is not valid JSON
  // is plain text and its tag is the live daily-log store (BUG-050).
  const taggedDailyLogs = typeof rawComment === 'string'
    ? extractDailyLogsFromTag(rawComment)
    : null
  // A JSON comment keeps `daily_logs` inside the payload (the legacy tab still
  // writes it, and an empty array is the delete tombstone). An array there is
  // authoritative over the stale column, including `[]`.
  let jsonDailyLogs = null
  let isJsonComment = false
  if (typeof rawComment === 'string' && rawComment.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(rawComment)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        isJsonComment = true
        if (Array.isArray(parsed.daily_logs)) jsonDailyLogs = parsed.daily_logs
      }
    } catch {}
  }
  const cleanComment = typeof rawComment === 'string' && !isJsonComment
    ? stripDailyLogsTag(stripWoMetaTag(stripInterruptionLogsTag(stripStatusHistTag(rawComment))))
    : rawComment

  const resolvedRollNo = row.RollNo ?? row.roll_no ?? woMeta?.roll_no
  const resolvedCreatedBy = row.CreatedBy || row.created_by || row.Requester || woMeta?.created_by
  const resolvedCompletedBy = row.CompletedBy || woMeta?.completed_by
  const resolvedCancellationReason = row.CancellationReason || woMeta?.cancellation_reason
  const resolvedWorkingDurationText = row.WorkingDurationText ?? woMeta?.working_duration_text
  const resolvedWorkingHours = row.WorkingHoursDecimal ?? woMeta?.working_hours_decimal
  const resolvedGrossHours = row.GrossDurationHours ?? woMeta?.gross_hours
  const resolvedOffShiftHours = row.OffShiftDurationHours ?? woMeta?.off_shift_hours
  const resolvedSundayHours = row.SundayDurationHours ?? woMeta?.sunday_hours
  const resolvedLostHours = row.LostDurationHours ?? woMeta?.lost_hours
  // The tag is the live store: `DailyLogs` is stripped from every write, so a
  // non-empty column is a frozen snapshot. When a valid tag exists it wins —
  // including a valid empty `[]` tag, so a delete stays deleted. A column-only
  // row (no tag) still reads from the column and seeds a tag on its next save.
  const commentDailyLogs = Array.isArray(taggedDailyLogs)
    ? taggedDailyLogs
    : (Array.isArray(jsonDailyLogs) ? jsonDailyLogs : null)
  const hydratedDailyLogsJson = commentDailyLogs ? JSON.stringify(commentDailyLogs) : null

  return {
    ...row,
    ...(cleanComment !== rawComment ? { Comment: cleanComment } : {}),
    ...(history.length > 0 ? { StatusHistory: history } : {}),
    ...(interruptionLogs.length > 0 ? { Interruption_Logs: interruptionLogs } : {}),
    ...(hydratedDailyLogsJson ? { DailyLogs: hydratedDailyLogsJson, daily_logs: hydratedDailyLogsJson } : {}),
    ...(resolvedRollNo !== undefined && resolvedRollNo !== '' ? { RollNo: resolvedRollNo, roll_no: resolvedRollNo } : {}),
    ...(resolvedCreatedBy ? { CreatedBy: resolvedCreatedBy } : {}),
    ...(resolvedCompletedBy ? { CompletedBy: resolvedCompletedBy } : {}),
    ...(resolvedCancellationReason ? { CancellationReason: resolvedCancellationReason } : {}),
    ...(resolvedWorkingDurationText !== undefined && resolvedWorkingDurationText !== '' ? { WorkingDurationText: resolvedWorkingDurationText } : {}),
    ...(typeof resolvedWorkingHours === 'number' ? { WorkingHoursDecimal: resolvedWorkingHours } : {}),
    ...(typeof resolvedGrossHours === 'number' ? { GrossDurationHours: resolvedGrossHours } : {}),
    ...(typeof resolvedOffShiftHours === 'number' ? { OffShiftDurationHours: resolvedOffShiftHours } : {}),
    ...(typeof resolvedSundayHours === 'number' ? { SundayDurationHours: resolvedSundayHours } : {}),
    ...(typeof resolvedLostHours === 'number' ? { LostDurationHours: resolvedLostHours } : {}),
  }
}

/* D1's `workorders` schema has no `UpdatedBy` column and stores the problem
 * cause only as `ProblemCause` (migration 0008). The edit/submit payloads also
 * carry the lowercase `problem_cause` for the legacy Supabase shape. Sending
 * either key makes D1 answer `no such column`, which the CAS path used to
 * mistake for a missing deployment and degrade to an absolute overwrite.
 * Strip the unsupported keys at the D1 boundary; Supabase payloads keep them. */
const D1_UNSUPPORTED_WORK_ORDER_FIELDS = ['UpdatedBy', 'problem_cause']

function encodeWorkOrderForProvider(item) {
  const encoded = encodeWorkOrderForDb(item)
  if (getActiveDbProvider() !== 'd1' || !encoded) return encoded
  const clean = { ...encoded }
  for (const key of D1_UNSUPPORTED_WORK_ORDER_FIELDS) delete clean[key]
  return clean
}

export const WorkOrderAPI = {
  ...rawWorkOrderClient,
  list: async (filters = {}) => {
    const res = await rawWorkOrderClient.list(filters)
    const items = Array.isArray(res) ? res : (res?.data || [])
    return items.filter((item) => !isSystemWorkOrder(item)).map(decodeWorkOrderFromDb)
  },
  get: async (id) => {
    const row = await rawWorkOrderClient.get(id)
    return row ? decodeWorkOrderFromDb(row) : row
  },
  create: async (item) => {
    const created = await rawWorkOrderClient.create(encodeWorkOrderForProvider(item))
    return created ? decodeWorkOrderFromDb(created) : created
  },
  update: async (id, item) => {
    const updated = await rawWorkOrderClient.update(id, encodeWorkOrderForProvider(item))
    return updated ? decodeWorkOrderFromDb(updated) : updated
  },
  updateCas: async (id, item, options = {}) => {
    try {
      const updated = await rawWorkOrderClient.updateCas(id, encodeWorkOrderForProvider(item), options)
      return updated ? decodeWorkOrderFromDb(updated) : updated
    } catch (err) {
      // Local-only deployments have no workorders table at all; fall back to
      // the absolute local path instead of failing the write. A missing
      // *column* is handled by the CAS retry above and must never reach this
      // branch — dropping the `updated_at` guard would silently re-enable
      // lost updates on the main work-order write paths.
      if (isMissingTableOnlyError(err)) {
        return WorkOrderAPI.update(id, item)
      }
      throw err
    }
  },
  rawList: async (filters = {}) => {
    return rawWorkOrderClient.list(filters)
  },
}

function technicianRegistryUnavailable(cause) {
  const err = new Error('ไม่สามารถอ่านทะเบียนช่างได้')
  err.code = 'TECH_REGISTRY_UNAVAILABLE'
  if (cause) err.cause = cause
  return err
}

/**
 * Reads the technician registry plus the row version the mutation must be
 * applied against. A failed cloud read becomes `TECH_REGISTRY_UNAVAILABLE` so
 * writers abort instead of saving a partial/empty list over the registry.
 */
async function readRegistrySnapshot() {
  const snap = await TechnicianAPI.list({ strict: true, withMeta: true })
  const items = Array.isArray(snap) ? snap : (Array.isArray(snap?.value) ? snap.value : [])
  const updatedAt = Array.isArray(snap) ? undefined : (snap?.updatedAt ?? null)
  return { items, updatedAt }
}

/**
 * Read → mutate → compare-and-set save, retried exactly once when another
 * admin won the race (the retry recomputes from a freshly read snapshot so
 * both mutations survive). Anything else is surfaced to the caller.
 */
async function mutateTechnicianRegistry(mutate) {
  let lastErr = null
  for (let attempt = 0; attempt < 2; attempt++) {
    const { items, updatedAt } = await readRegistrySnapshot()
    const { next, result } = mutate(items)
    try {
      await TechnicianAPI.saveAll(next, { expectedUpdatedAt: updatedAt })
      return { list: next, result }
    } catch (err) {
      lastErr = err
      if (err?.code === 'TECH_REGISTRY_CONFLICT' && attempt === 0) continue
      throw err
    }
  }
  throw lastErr
}

/* The registry key is the technician's full name, but every work-order reader
 * splits the assignment string on `,`. A name that contains a comma therefore
 * becomes two phantom technicians and the availability lock stops matching it.
 * Reject it at the registry boundary (UI validates first with a friendly toast;
 * this guard covers imports and any other writer). */
function assertAssignableTechnicianName(item) {
  if (!item || item.Name === undefined) return
  if (!hasTechnicianNameSeparator(item.Name)) return
  const err = new Error('ชื่อช่างต้องไม่มีเครื่องหมายจุลภาค (,) เพราะระบบใช้เครื่องหมายนี้แยกชื่อช่างหลายคน')
  err.code = 'TECH_NAME_INVALID'
  throw err
}

export const TechnicianAPI = {
  tableName: 'appconfigs',
  realtimeTables: ['appconfigs', 'workorders'],
  // No options = the legacy lenient read every UI path depends on (offline
  // cache / DEFAULT_TECHS). `strict`/`withMeta` are opt-in write-path reads.
  list: async (options = {}) => {
    try {
      return await getSystemConfig('technicians', {
        legacyWorkOrderId: 'SYS_TECHNICIANS',
        localCacheKey: 'txops_tbl_technicians',
        defaultValue: DEFAULT_TECHS,
        throwOnCloudError: Boolean(options.strict),
        withMeta: Boolean(options.withMeta),
      })
    } catch (cause) {
      if (cause?.code === 'SYSTEM_CONFIG_CLOUD_ERROR') throw technicianRegistryUnavailable(cause)
      throw cause
    }
  },
  saveAll: async (techsList, options = {}) => {
    const normalized = Array.isArray(techsList) ? techsList : []
    await saveSystemConfigVersioned('technicians', normalized, {
      legacyWorkOrderId: 'SYS_TECHNICIANS',
      localCacheKey: 'txops_tbl_technicians',
      expectedUpdatedAt: options.expectedUpdatedAt ?? null,
    })
  },
  create: async (item) => {
    assertAssignableTechnicianName(item)
    const { result } = await mutateTechnicianRegistry((list) => {
      const normalizedName = String(item?.Name || '').trim().toLowerCase()
      if (normalizedName && list.some((t) => String(t?.Name || '').trim().toLowerCase() === normalizedName)) {
        const err = new Error(`มีชื่อช่าง "${String(item.Name).trim()}" อยู่ในระบบแล้ว`)
        err.code = 'DUPLICATE_TECHNICIAN_NAME'
        throw err
      }
      const isTaken = (id) => list.some((t) => t.id === id || t.Technician_ID === id)
      // The UI pre-allocates TECH-nnn from its local list; two admins can pick
      // the same one. Trust a requested id only when it is still free, then
      // allocate the next free id from the live registry.
      const requestedId = item.id || item.Technician_ID
      let nextId = requestedId && !isTaken(requestedId) ? requestedId : null
      if (!nextId) {
        const maxNum = list.reduce((max, t) => {
          const m = String(t?.id || t?.Technician_ID || '').match(/^TECH-(\d+)$/i)
          return m ? Math.max(max, Number(m[1])) : max
        }, 0)
        let nextNum = Math.max(maxNum, list.length) + 1
        nextId = `TECH-${String(nextNum).padStart(3, '0')}`
        while (isTaken(nextId)) {
          nextNum += 1
          nextId = `TECH-${String(nextNum).padStart(3, '0')}`
        }
      }
      const newItem = { ...item, id: nextId, Technician_ID: nextId }
      return { next: [...list, newItem], result: newItem }
    })
    return result
  },
  update: async (id, item) => {
    assertAssignableTechnicianName(item)
    const { result } = await mutateTechnicianRegistry((list) => {
      const normalizedName = String(item?.Name || '').trim().toLowerCase()
      if (
        normalizedName &&
        list.some(
          (t) =>
            t.id !== id &&
            t.Technician_ID !== id &&
            String(t?.Name || '').trim().toLowerCase() === normalizedName
        )
      ) {
        const err = new Error(`มีชื่อช่าง "${String(item.Name).trim()}" อยู่ในระบบแล้ว`)
        err.code = 'DUPLICATE_TECHNICIAN_NAME'
        throw err
      }
      return {
        next: list.map((t) => (t.id === id || t.Technician_ID === id ? { ...t, ...item, id } : t)),
        result: { ...item, id },
      }
    })
    return result
  },
  delete: async (id) => {
    await mutateTechnicianRegistry((list) => ({
      next: list.filter((t) => t.id !== id && t.Technician_ID !== id),
      result: undefined,
    }))
  },
}

export const KpiSettingsAPI     = createEntityClient('kpi_settings', { stampUpdatedAtOnCreate: true })
export const PMPlanAPI          = createEntityClient('pmplans')

const CENTER_CHECK_INIT_KEY = 'center_checks_initialized'

function isTruthyFlag(value) {
  if (value === true || value === 1) return true
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase()
    return normalized === 'true' || normalized === '1'
  }
  return false
}

// The "sample data already initialized" state must live on the server: a
// per-device localStorage flag replays the 94 seeded samples on every new
// browser once the table is empty (e.g. after a delete whose blob write failed).
async function isCenterCheckInitialized() {
  try {
    // Strict read: without it a cloud error returns the `false` default and the
    // caller seeds the 94 bundled samples onto a device that simply could not
    // reach the server.
    const value = await getSystemConfig(CENTER_CHECK_INIT_KEY, { defaultValue: false, throwOnCloudError: true })
    if (isTruthyFlag(value)) return true
  } catch {
    // Fail closed: an unreadable server state counts as initialized, so no
    // sample data is ever shown when the truth is unknown.
    return true
  }
  try {
    return localStorage.getItem('txops_cc_initialized') === '1'
  } catch {
    return false
  }
}

async function markCenterCheckInitialized() {
  try { localStorage.setItem('txops_cc_initialized', '1') } catch {}
  try {
    await saveSystemConfig(CENTER_CHECK_INIT_KEY, true)
  } catch (err) {
    console.warn('[CenterCheckAPI] Could not persist initialization marker:', err?.message || err)
  }
}

function centerCheckIdentityKeys(row) {
  const keys = []
  for (const value of [row?.id, row?._id, row?.doc_no]) {
    const key = String(value ?? '').trim()
    if (key && !keys.includes(key)) keys.push(key)
  }
  return keys
}

function needleConditionIdentityKeys(row) {
  const keys = []
  for (const value of [row?.id, row?._id, row?.doc_no]) {
    const key = String(value ?? '').trim()
    if (key && !keys.includes(key)) keys.push(key)
  }
  return keys
}

async function loadRowIdentityKeys(table, id, keysOf, extraColumns = []) {
  for (const column of ['id', ...extraColumns]) {
    try {
      const res = await db.from(table).select('*').eq(column, id).maybeSingle()
      if (res?.data) {
        const keys = keysOf(res.data)
        if (keys.length > 0) return keys
      }
    } catch {
      // Probe failure: keep the caller's id so the operation still proceeds.
    }
  }
  return [String(id)]
}

function isLegacyBlobConflictError(err) {
  if (!err) return false
  if (err.code === 'TECH_REGISTRY_CONFLICT') return true
  return /ถูกแก้ไขโดยผู้ใช้อื่น|conflict|ถูกแก้ไขพร้อมกัน/i.test(String(err.message || err))
}

async function readLegacyBlobSnapshot({ key, legacyWorkOrderId, localCacheKey }) {
  const read = await getSystemConfig(key, {
    legacyWorkOrderId,
    localCacheKey,
    defaultValue: null,
    withMeta: true,
    throwOnCloudError: true,
  })
  if (Array.isArray(read)) return { rows: read, updatedAt: null }
  if (read && typeof read === 'object' && Object.prototype.hasOwnProperty.call(read, 'value')) {
    return {
      rows: Array.isArray(read.value) ? read.value : null,
      updatedAt: read.updatedAt ?? null,
    }
  }
  return { rows: null, updatedAt: null }
}

async function writeLegacyBlobRows({
  key,
  legacyWorkOrderId,
  localCacheKey,
  rows,
  expectedUpdatedAt,
}) {
  if (typeof saveSystemConfigVersioned === 'function') {
    await saveSystemConfigVersioned(key, rows, {
      expectedUpdatedAt,
      legacyWorkOrderId,
      localCacheKey,
    })
    return
  }
  await saveSystemConfig(key, rows, { legacyWorkOrderId, localCacheKey })
}

async function removeRowFromLegacyBlob({
  key,
  legacyWorkOrderId,
  localCacheKey,
  removedKeys,
  keysOf,
}) {
  const ids = new Set((Array.isArray(removedKeys) ? removedKeys : [removedKeys])
    .map((value) => String(value ?? '').trim())
    .filter(Boolean))
  if (ids.size === 0) return
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const snapshot = await readLegacyBlobSnapshot({ key, legacyWorkOrderId, localCacheKey })
    if (!Array.isArray(snapshot.rows)) return
    const survivors = snapshot.rows.filter((row) => !keysOf(row).some((identity) => ids.has(identity)))
    if (survivors.length === snapshot.rows.length) return
    try {
      await writeLegacyBlobRows({
        key,
        legacyWorkOrderId,
        localCacheKey,
        rows: survivors,
        expectedUpdatedAt: snapshot.updatedAt,
      })
      return
    } catch (err) {
      if (!isLegacyBlobConflictError(err) || attempt === 2) throw err
    }
  }
}

async function updateRowInLegacyBlob({
  key,
  legacyWorkOrderId,
  localCacheKey,
  id,
  item,
  keysOf,
  expectedUpdatedAt = null,
  conflictErrorFactory = null,
}) {
  const targetId = String(id ?? '').trim()
  if (!targetId) return null
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const snapshot = await readLegacyBlobSnapshot({ key, legacyWorkOrderId, localCacheKey })
    if (!Array.isArray(snapshot.rows)) return null
    let mergedRecord = null
    let versionConflict = false
    const updated = snapshot.rows.map((row) => {
      if (mergedRecord || versionConflict) return row
      if (!keysOf(row).includes(targetId)) return row
      if (expectedUpdatedAt !== null && expectedUpdatedAt !== undefined) {
        const currentVersion = row.updated_at ?? row.Updated_At ?? null
        if (String(currentVersion ?? '') !== String(expectedUpdatedAt)) {
          versionConflict = true
          return row
        }
      }
      mergedRecord = { ...row, ...item, id: row.id || row._id || targetId }
      return mergedRecord
    })
    if (versionConflict) {
      throw conflictErrorFactory
        ? conflictErrorFactory()
        : new Error(`ข้อมูลถูกแก้ไขโดยผู้ใช้อื่นระหว่างบันทึก (${targetId}) กรุณาลองใหม่อีกครั้ง`)
    }
    if (!mergedRecord) return null
    try {
      await writeLegacyBlobRows({
        key,
        legacyWorkOrderId,
        localCacheKey,
        rows: updated,
        expectedUpdatedAt: snapshot.updatedAt,
      })
      return mergedRecord
    } catch (err) {
      if (!isLegacyBlobConflictError(err) || attempt === 2) throw err
    }
  }
  return null
}

function buildRecordConflictError(id, options = {}) {
  const conflictErr = new Error(
    options?.conflictMessage || `ข้อมูลถูกแก้ไขโดยผู้ใช้อื่นระหว่างบันทึก (${id}) กรุณาลองใหม่อีกครั้ง`
  )
  conflictErr.code = options?.conflictCode || 'RECORD_CONFLICT'
  return conflictErr
}

async function updateCasWithLegacyBlobFallback({
  rawClient,
  api,
  legacy,
  id,
  item,
  options = {},
}) {
  const { expectedUpdatedAt = null } = options
  try {
    return await rawClient.updateCas(id, item, options)
  } catch (err) {
    if (isAuthOrPermError(err)) throw err
    const conflictCode = options?.conflictCode || 'RECORD_CONFLICT'
    const tableMissing = isMissingTableOnlyError(err)
    const rowConflict = err?.code === conflictCode
    if (!tableMissing && !rowConflict) throw err
    if (rowConflict) {
      let tableRow = null
      try {
        tableRow = await rawClient.get(id)
      } catch (probeErr) {
        if (!isMissingRowErrorStrict(probeErr) && !isMissingTableOnlyError(probeErr)) {
          throw probeErr
        }
      }
      if (tableRow) throw err
    }
    const conflictError = () => buildRecordConflictError(id, options)
    const legacyUpdated = await updateRowInLegacyBlob({
      ...legacy,
      id,
      item: { ...item, updated_at: new Date().toISOString() },
      expectedUpdatedAt,
      conflictErrorFactory: conflictError,
    })
    if (legacyUpdated) return legacyUpdated
    if (!tableMissing) throw err
    let localRow = null
    try {
      localRow = await rawClient.get(id)
    } catch (localErr) {
      if (!isMissingRowErrorStrict(localErr) && !isMissingTableOnlyError(localErr)) {
        throw localErr
      }
    }
    if (localRow) {
      const localVersion = localRow.updated_at ?? localRow.Updated_At ?? null
      if (expectedUpdatedAt !== null && String(localVersion ?? '') !== String(expectedUpdatedAt)) {
        throw conflictError()
      }
    } else if (expectedUpdatedAt !== null) {
      throw conflictError()
    }
    return await api.update(id, item)
  }
}

const rawCenterCheckClient = createEntityClient('center_checks', { stampUpdatedAtOnCreate: true })
export const CenterCheckAPI = {
  ...rawCenterCheckClient,
  updateCas: async (id, item, options = {}) => updateCasWithLegacyBlobFallback({
    rawClient: rawCenterCheckClient,
    api: CenterCheckAPI,
    legacy: {
      key: 'center_checks',
      legacyWorkOrderId: 'SYS_CENTER_CHECKS',
      localCacheKey: 'txops_tbl_center_checks',
      keysOf: centerCheckIdentityKeys,
    },
    id,
    item,
    options,
  }),
  list: async () => {
    // Primary: dedicated center_checks table (migrated from legacy appconfigs blob)
    let tableOk = false
    try {
      const data = await rawCenterCheckClient.list()
      if (Array.isArray(data)) {
        tableOk = true
        if (data.length > 0) {
          let legacyFlag = false
          try { legacyFlag = localStorage.getItem('txops_cc_initialized') === '1' } catch {}
          if (!legacyFlag) await markCenterCheckInitialized()
          try {
            const legacy = await getSystemConfig('center_checks', {
              legacyWorkOrderId: 'SYS_CENTER_CHECKS',
              localCacheKey: 'txops_tbl_center_checks',
              throwOnCloudError: false,
              defaultValue: [],
            })
            if (Array.isArray(legacy) && legacy.length > 0) {
              const seenKeys = new Set()
              for (const row of data) for (const key of centerCheckIdentityKeys(row)) seenKeys.add(key)
              const merged = [...data]
              for (const row of legacy) {
                const keys = centerCheckIdentityKeys(row)
                if (keys.some((key) => seenKeys.has(key))) continue
                for (const key of keys) seenKeys.add(key)
                merged.push(row)
              }
              return merged
            }
          } catch {}
          return data
        }
      }
    } catch (e) {
      if (shouldPropagateListError(e)) throw e
    }

    const alreadyInitialized = await isCenterCheckInitialized()

    // Fallback: legacy appconfigs blob (do not resurrect sample data once emptied).
    // Strict read: an unreadable blob must never fall back to the bundled samples.
    let fallback
    try {
      fallback = await getSystemConfig('center_checks', {
        legacyWorkOrderId: 'SYS_CENTER_CHECKS',
        localCacheKey: 'txops_tbl_center_checks',
        throwOnCloudError: true,
        defaultValue: alreadyInitialized ? [] : initialCenterChecks,
      })
    } catch (err) {
      if (shouldPropagateListError(err)) throw err
      // The strict read skips getSystemConfig's own cache fallback, so serve the
      // rows it cached on its last successful read: an offline device keeps its
      // real data. With no usable cache, fail closed to [] (never the samples).
      console.warn('[CenterCheckAPI] Center-check blob unreadable, falling back to the local cache:', err?.message || err)
      try {
        const raw = localStorage.getItem('txops_tbl_center_checks')
        const cached = raw ? JSON.parse(raw) : null
        if (Array.isArray(cached)) return cached
      } catch { /* unreadable cache: fail closed to no rows */ }
      return []
    }
    if (tableOk && alreadyInitialized && Array.isArray(fallback) && fallback.length === 0) {
      return []
    }
    return fallback
  },
  saveAll: async (checksList) => {
    // Diff-sync rows in the dedicated table so a mid-loop error never leaves deleted rows lost
    if (!Array.isArray(checksList)) return
    try {
      const existing = await rawCenterCheckClient.list()
      const existingList = Array.isArray(existing) ? existing : []
      const existingByKey = new Map()
      for (const row of existingList) {
        const key = row?.id || row?.doc_no
        if (key) existingByKey.set(key, row)
      }

      const retainedKeys = new Set()
      for (const item of checksList) {
        const key = item?.id || item?.doc_no
        if (key && existingByKey.has(key)) {
          const prev = existingByKey.get(key)
          retainedKeys.add(prev.id || prev.doc_no)
          await rawCenterCheckClient.update(prev.id || prev.doc_no, item)
        } else {
          await rawCenterCheckClient.create(item)
        }
      }

      for (const row of existingList) {
        const key = row?.id || row?.doc_no
        if (key && !retainedKeys.has(key)) {
          await rawCenterCheckClient.delete(row.id || row.doc_no)
        }
      }
      return
    } catch (e) {
      rethrowUnlessSchemaFallback(e, true)
      console.warn('CenterCheck saveAll table write failed, falling back to sys config:', e)
    }

    // Legacy fallback: appconfigs blob (persist empty [] instead of deleting key so secondary devices don't resurrect samples)
    if (!checksList || checksList.length === 0) {
      await markCenterCheckInitialized()
      await saveSystemConfig('center_checks', [], {
        legacyWorkOrderId: 'SYS_CENTER_CHECKS',
        localCacheKey: 'txops_tbl_center_checks',
      })
      return
    }
    await saveSystemConfig('center_checks', checksList, {
      legacyWorkOrderId: 'SYS_CENTER_CHECKS',
      localCacheKey: 'txops_tbl_center_checks',
    })
  },
  create: async (item) => {
    const newItem = { ...item, id: item.id || `cc_${Date.now()}` }
    try {
      return await rawCenterCheckClient.create(newItem)
    } catch (e) {
      rethrowUnlessSchemaFallback(e, true)
    }

    const list = await CenterCheckAPI.list()
    const updated = [newItem, ...list]
    await CenterCheckAPI.saveAll(updated)
    return newItem
  },
  update: async (id, item) => {
    try {
      return await rawCenterCheckClient.update(id, item)
    } catch (e) {
      if (isMissingRowErrorStrict(e)) {
        const legacyUpdated = await updateRowInLegacyBlob({
          key: 'center_checks',
          legacyWorkOrderId: 'SYS_CENTER_CHECKS',
          localCacheKey: 'txops_tbl_center_checks',
          id,
          item,
          keysOf: centerCheckIdentityKeys,
        })
        if (legacyUpdated) return legacyUpdated
      }
      rethrowUnlessSchemaFallback(e, true)
    }

    const list = await CenterCheckAPI.list()
    let mergedRecord = null
    const updated = list.map((c) => {
      if (c.id === id || c.doc_no === id) {
        mergedRecord = { ...c, ...item, id: c.id || id }
        return mergedRecord
      }
      return c
    })
    await CenterCheckAPI.saveAll(updated)
    return mergedRecord || { ...item, id }
  },
  delete: async (id) => {
    try {
      const identityKeys = await loadRowIdentityKeys('center_checks', id, centerCheckIdentityKeys, ['doc_no'])
      await rawCenterCheckClient.delete(id)
      await markCenterCheckInitialized()
      // Always drop this row from the legacy blob: a merged list would
      // resurrect a deleted row whose blob copy was left behind.
      await removeRowFromLegacyBlob({
        key: 'center_checks',
        legacyWorkOrderId: 'SYS_CENTER_CHECKS',
        localCacheKey: 'txops_tbl_center_checks',
        removedKeys: [...identityKeys, String(id)],
        keysOf: centerCheckIdentityKeys,
      })
      return true
    } catch (e) {
      rethrowUnlessSchemaFallback(e, true)
    }
    const list = await CenterCheckAPI.list()
    await CenterCheckAPI.saveAll(list.filter((c) => c.id !== id && c.doc_no !== id))
    return true
  },
}

export const NEEDLE_STATUSES = [
  { value: 'สึกเล็กน้อย', label: 'สึกเล็กน้อย', color: 'emerald', bg: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20' },
  { value: 'สึกปานกลาง', label: 'สึกปานกลาง', color: 'amber', bg: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20' },
  { value: 'สึกมาก', label: 'สึกมาก', color: 'orange', bg: 'bg-orange-500/10 text-orange-600 dark:text-orange-400 border-orange-500/20' },
  { value: 'สึกมาก(ควรเปลี่ยน)', label: 'สึกมาก(ควรเปลี่ยน)', color: 'rose', bg: 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20' },
  { value: 'ระบุเอง', label: 'ระบุเอง', color: 'blue', bg: 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20' },
]

const rawNeedleConditionClient = createEntityClient('needle_conditions')

// The dedicated needle_conditions table exists in the Cloudflare D1 schema.
// On the Supabase fallback (table absent) the legacy appconfigs / SYS blob is
// used instead — probing first avoids the silent localStorage write path.
async function needleConditionTableReady() {
  try {
    const { error } = await db.from('needle_conditions').select('id').limit(1)
    return !error
  } catch {
    return false
  }
}

const needleConditionBlob = (options = {}) =>
  getSystemConfig('needle_conditions', {
    legacyWorkOrderId: 'SYS_NEEDLE_CONDITIONS',
    localCacheKey: 'txops_tbl_needle_conditions',
    defaultValue: [],
    ...options,
  })

export const NeedleConditionAPI = {
  ...rawNeedleConditionClient,
  realtimeTables: ['needle_conditions', 'appconfigs'],
  updateCas: async (id, item, options = {}) => updateCasWithLegacyBlobFallback({
    rawClient: rawNeedleConditionClient,
    api: NeedleConditionAPI,
    legacy: {
      key: 'needle_conditions',
      legacyWorkOrderId: 'SYS_NEEDLE_CONDITIONS',
      localCacheKey: 'txops_tbl_needle_conditions',
      keysOf: needleConditionIdentityKeys,
    },
    id,
    item,
    options,
  }),
  list: async () => {
    // Primary: dedicated needle_conditions table
    try {
      const data = await rawNeedleConditionClient.list()
      if (Array.isArray(data) && data.length > 0) {
        try {
          const legacy = await needleConditionBlob()
          if (Array.isArray(legacy) && legacy.length > 0) {
            const seenKeys = new Set()
            for (const row of data) for (const key of needleConditionIdentityKeys(row)) seenKeys.add(key)
            const merged = [...data]
            for (const row of legacy) {
              const keys = needleConditionIdentityKeys(row)
              if (keys.some((key) => seenKeys.has(key))) continue
              for (const key of keys) seenKeys.add(key)
              merged.push(row)
            }
            return merged
          }
        } catch {}
        return data
      }
    } catch (e) {
      if (shouldPropagateListError(e)) throw e
      console.warn('NeedleCondition direct table load error, falling back to sys config:', e)
    }

    // Fallback: legacy blob (records written before the table existed)
    try {
      return await needleConditionBlob({ throwOnCloudError: true })
    } catch (e) {
      if (shouldPropagateListError(e)) throw e
      return needleConditionBlob()
    }
  },
  saveAll: async (recordsList) => {
    const list = Array.isArray(recordsList) ? recordsList : []
    if (await needleConditionTableReady()) {
      try {
        await syncEntityListRows({
          client: rawNeedleConditionClient,
          recordsList: list,
          getKey: (r) => r?.id,
        })
        return
      } catch (e) {
        rethrowUnlessSchemaFallback(e, true)
        console.warn('NeedleCondition saveAll table write failed, falling back to sys config:', e)
      }
    }

    if (list.length === 0) {
      await deleteSystemConfig('needle_conditions', {
        legacyWorkOrderId: 'SYS_NEEDLE_CONDITIONS',
        localCacheKey: 'txops_tbl_needle_conditions',
      })
      return
    }
    await saveSystemConfig('needle_conditions', list, {
      legacyWorkOrderId: 'SYS_NEEDLE_CONDITIONS',
      localCacheKey: 'txops_tbl_needle_conditions',
    })
  },
  create: async (item) => {
    const newItem = {
      ...item,
      id: item.id || `nc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      created_at: item.created_at || new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }
    if (await needleConditionTableReady()) {
      try {
        return await rawNeedleConditionClient.create(newItem)
      } catch (e) {
        rethrowUnlessSchemaFallback(e, true)
        console.warn('NeedleCondition row insert failed, falling back to sys config:', e)
      }
    }
    const list = await NeedleConditionAPI.list()
    await NeedleConditionAPI.saveAll([newItem, ...list])
    return newItem
  },
  update: async (id, item) => {
    const payload = { ...item, updated_at: new Date().toISOString() }
    if (await needleConditionTableReady()) {
      try {
        return await rawNeedleConditionClient.update(id, payload)
      } catch (e) {
        if (isMissingRowErrorStrict(e)) {
          const legacyUpdated = await updateRowInLegacyBlob({
            key: 'needle_conditions',
            legacyWorkOrderId: 'SYS_NEEDLE_CONDITIONS',
            localCacheKey: 'txops_tbl_needle_conditions',
            id,
            item: payload,
            keysOf: needleConditionIdentityKeys,
          })
          if (legacyUpdated) return legacyUpdated
        }
        rethrowUnlessSchemaFallback(e, true)
        console.warn('NeedleCondition row update failed, falling back to sys config:', e)
      }
    }
    const list = await NeedleConditionAPI.list()
    let mergedRecord = null
    const updated = list.map((r) => {
      if (r.id === id) {
        mergedRecord = { ...r, ...payload }
        return mergedRecord
      }
      return r
    })
    await NeedleConditionAPI.saveAll(updated)
    return mergedRecord || { ...payload, id }
  },
  delete: async (id) => {
    if (await needleConditionTableReady()) {
      try {
        const identityKeys = await loadRowIdentityKeys('needle_conditions', id, needleConditionIdentityKeys)
        await rawNeedleConditionClient.delete(id)
        await removeRowFromLegacyBlob({
          key: 'needle_conditions',
          legacyWorkOrderId: 'SYS_NEEDLE_CONDITIONS',
          localCacheKey: 'txops_tbl_needle_conditions',
          removedKeys: [...identityKeys, String(id)],
          keysOf: needleConditionIdentityKeys,
        })
        return true
      } catch (e) {
        rethrowUnlessSchemaFallback(e, true)
        console.warn('NeedleCondition row delete failed, falling back to sys config:', e)
      }
    }
    const list = await NeedleConditionAPI.list()
    await NeedleConditionAPI.saveAll(list.filter((r) => r.id !== id && r._id !== id))
    return true
  },
}

export const ChecklistConfigAPI = createEntityClient('checklist_configs')

const STOCK_CAS_ENDPOINT = '/api/d1/stock-cas'

async function readStockCasJson(res) {
  try {
    return await res.json()
  } catch {
    return null
  }
}

function stockCasError(message, { status, current, stale = false } = {}) {
  const err = new Error(message)
  if (status) err.status = status
  if (current !== undefined) err.current = current
  if (stale) err.stale = true
  if (status === 409 || stale) err.code = 'RECORD_CONFLICT'
  return err
}

async function postStockCasAttempt({ id, expectedStock, nextStock, status, fields, txn, expectedUpdatedAt }) {
  const token = getAuthToken()
  const headers = { 'Content-Type': 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`

  const payload = { id, expectedStock, stockQty: nextStock, status }
  if (fields && Object.keys(fields).length > 0) payload.fields = fields
  if (txn && typeof txn === 'object') payload.txn = txn
  if (String(expectedUpdatedAt || '').trim()) {
    payload.expectedUpdatedAt = String(expectedUpdatedAt).trim()
  }

  const res = await fetch(STOCK_CAS_ENDPOINT, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  })
  const body = await readStockCasJson(res)

  if (res.status === 409) {
    return { conflict: true, current: body?.current || null, error: body?.error || '' }
  }
  if (!res.ok || body?.error) {
    throw stockCasError(body?.error || `${res.status} ${res.statusText}`, {
      status: res.status,
      current: body?.current,
    })
  }
  return { conflict: false, data: body?.data ?? null, replayed: Boolean(body?.replayed), txnId: body?.txnId || null }
}

/**
 * Atomic conditional stock update for spareparts.
 *
 * The caller passes the stock it computed from (expectedStock) and the desired
 * stock (nextStock). If another client changed the row in between, the server
 * returns 409, this helper re-reads the live part, asks `recompute(live)` for a
 * new expected/next pair, and retries exactly once. If the retry also loses (or
 * the recompute throws, e.g. insufficient stock), the error is surfaced instead
 * of overwriting the concurrent writer.
 *
 * Returns { data, previousPart, expectedStock, nextStock, retried }.
 *
 * `options.txn` ({ TXN_Type, Reference, Reference_Type, Note, Performed_By })
 * makes the D1 endpoint insert the StockTxn ledger row in the SAME atomic batch
 * as the stock update. Callers that pass `txn` MUST NOT create that StockTxn
 * separately through StockTxnAPI, or the movement will be double-counted.
 */
async function updateSparePartStockCas(options = {}) {
  const id = String(options.id || '').trim()
  if (!id) throw stockCasError('ต้องระบุรหัสอะไหล่สำหรับปรับสต็อก', { status: 400 })

  let expectedStock = toNumber(options.expectedStock)
  let nextStock = toNumber(options.nextStock)
  let status = String(options.status || '').trim()
  const partSnapshot = options.part || null
  const recompute = typeof options.recompute === 'function' ? options.recompute : null
  let fields = options.fields && typeof options.fields === 'object' ? { ...options.fields } : null
  const txn = options.txn && typeof options.txn === 'object' ? { ...options.txn } : null
  let expectedUpdatedAt = String(options.expectedUpdatedAt ?? '').trim()

  if (!Number.isFinite(expectedStock) || !Number.isFinite(nextStock) || nextStock < 0) {
    throw stockCasError('จำนวนสต็อกสำหรับปรับไม่ถูกต้อง', { status: 400 })
  }
  if (!status) throw stockCasError('ต้องระบุสถานะสต็อก', { status: 400 })

  // Supabase remains a development-only fallback; production is D1 and uses CAS.
  // The atomic `txn` ledger insert is D1-only, so this fallback ignores `txn`.
  if (getActiveDbProvider() !== 'd1') {
    const saved = await SparePartAPI.update(id, {
      ...(partSnapshot || {}),
      ...(fields || {}),
      Stock_Qty: nextStock,
      Status: status,
    })
    if (txn) {
      // Dev/Supabase fallback has no atomic batch: write the ledger row right
      // after the stock update so callers that passed `txn` still get a row.
      const payload = buildStockTxnRecord({
        txnType: txn.TXN_Type,
        part: saved || partSnapshot || {},
        partId: id,
        qtyBefore: expectedStock,
        qtyChange: nextStock - expectedStock,
        qtyAfter: nextStock,
        reference: txn.Reference,
        referenceType: txn.Reference_Type,
        performedBy: txn.Performed_By,
        note: txn.Note,
      })
      await StockTxnAPI.create(payload)
    }
    return {
      data: saved,
      previousPart: { ...(partSnapshot || saved || { id }), id, Stock_Qty: expectedStock },
      expectedStock,
      nextStock,
      retried: false,
      txnApplied: Boolean(txn),
    }
  }

  let attempt = await postStockCasAttempt({ id, expectedStock, nextStock, status, fields, txn, expectedUpdatedAt })
  let retried = false
  let previousPart = { ...(partSnapshot || {}), id, Stock_Qty: expectedStock }

  if (attempt.conflict) {
    retried = true
    let live
    try {
      live = await SparePartAPI.get(id)
    } catch (readErr) {
      if (!isMissingRowErrorStrict(readErr)) {
        // A transient read failure is not a deletion: keep the conflict
        // retryable and name the real problem.
        throw stockCasError('ตรวจสอบสต็อกล่าสุดไม่สำเร็จ กรุณาตรวจสอบการเชื่อมต่อแล้วลองใหม่', {
          status: 409,
          stale: false,
          cause: readErr,
        })
      }
      live = null
    }
    if (!live) {
      throw stockCasError(`ไม่พบข้อมูลอะไหล่ ${id} ในระบบ (อาจถูกลบไปแล้ว)`, {
        status: 404,
        stale: true,
      })
    }
    if (!recompute) {
      throw stockCasError(
        `สต็อกถูกแก้ไขโดยผู้ใช้อื่น (ล่าสุด ${toNumber(live.Stock_Qty)}${live.Unit ? ` ${live.Unit}` : ''}) กรุณาตรวจสอบแล้วลองใหม่`,
        { status: 409, current: live, stale: true }
      )
    }

    const rec = recompute(live) || {}
    expectedStock = toNumber(rec.expectedStock ?? live.Stock_Qty)
    nextStock = toNumber(rec.nextStock ?? expectedStock)
    status = String(rec.status || status).trim()
    if (rec.fields && typeof rec.fields === 'object') fields = { ...rec.fields }
    if (Object.prototype.hasOwnProperty.call(rec, 'expectedUpdatedAt')) {
      expectedUpdatedAt = String(rec.expectedUpdatedAt ?? '').trim()
    } else if (Object.prototype.hasOwnProperty.call(live, 'updated_at')) {
      expectedUpdatedAt = String(live.updated_at ?? '').trim()
    }
    previousPart = { ...live, id, Stock_Qty: expectedStock }

    if (!Number.isFinite(expectedStock) || !Number.isFinite(nextStock) || nextStock < 0) {
      throw stockCasError('จำนวนสต็อกหลังคำนวณใหม่ไม่ถูกต้อง', { status: 409, current: live, stale: true })
    }

    attempt = await postStockCasAttempt({ id, expectedStock, nextStock, status, fields, txn, expectedUpdatedAt })
    if (attempt.conflict) {
      throw stockCasError(
        `สต็อกถูกแก้ไขซ้ำระหว่างบันทึก (ล่าสุด ${toNumber(attempt.current?.Stock_Qty ?? live.Stock_Qty)}) กรุณาลองใหม่อีกครั้ง`,
        { status: 409, current: attempt.current || live, stale: true }
      )
    }
  }

  return {
    data: attempt.data,
    previousPart,
    expectedStock,
    nextStock,
    retried,
    replayed: Boolean(attempt.replayed),
    txnId: attempt.txnId || null,
    txnApplied: Boolean(txn),
  }
}

const PO_RECEIVE_CLAIM_ENDPOINT = '/api/d1/po-claim'
const PO_RECEIVE_CLAIM_UNSUPPORTED_STATUSES = new Set([404, 405, 501])

function poReceiveClaimError(message, { status, claim } = {}) {
  const err = new Error(message)
  if (status) err.status = status
  if (claim !== undefined) err.claim = claim
  err.claimConflict = status === 409
  return err
}

function isPOReceiveClaimUnavailable(status, body) {
  if (PO_RECEIVE_CLAIM_UNSUPPORTED_STATUSES.has(status)) return true
  if (status < 500) return false
  const msg = String(body?.error || '')
  return /no such table|po_receive_claims|not implemented/i.test(msg)
}

async function postPOReceiveClaim(poId, action) {
  const token = getAuthToken()
  const headers = { 'Content-Type': 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`

  const res = await fetch(PO_RECEIVE_CLAIM_ENDPOINT, {
    method: 'POST',
    headers,
    body: JSON.stringify({ poId, action }),
  })
  let body = null
  try {
    body = await res.json()
  } catch {
    body = null
  }
  return { res, body }
}

/**
 * Claims a PO for quick receive before any stock is applied.
 * The server requires admin or live `purchasing` add/edit permission; other
 * non-viewer roles receive 403 and no claim is taken.
 * Returns { claimed, supported }. When the endpoint is not deployed yet the
 * caller falls back to the previous (unclaimed) path so dev/tests keep working.
 * A live claim by anyone (including the same user in another tab) throws 409
 * with `claimConflict = true`.
 */
async function claimPurchaseOrderReceive(poId) {
  const id = String(poId || '').trim()
  if (!id) return { claimed: false, supported: false }

  let result
  try {
    result = await postPOReceiveClaim(id, 'claim')
  } catch {
    return { claimed: false, supported: false }
  }

  const { res, body } = result
  if (isPOReceiveClaimUnavailable(res.status, body)) {
    return { claimed: false, supported: false }
  }
  if (res.status === 409) {
    throw poReceiveClaimError(body?.error || 'ใบสั่งซื้อนี้กำลังถูกบันทึกโดยผู้ใช้อื่น', {
      status: 409,
      claim: body?.claim || null,
    })
  }
  if (!res.ok || body?.error) {
    throw poReceiveClaimError(body?.error || `${res.status} ${res.statusText}`, { status: res.status })
  }
  return { claimed: true, supported: true, claim: body?.data || null }
}

/**
 * Releases the caller's receive claim. Safe/idempotent: never deletes a claim
 * held by another user. Falls back silently when the endpoint is unavailable.
 */
async function releasePurchaseOrderReceive(poId) {
  const id = String(poId || '').trim()
  if (!id) return { released: false, supported: false }

  let result
  try {
    result = await postPOReceiveClaim(id, 'release')
  } catch {
    return { released: false, supported: false }
  }

  const { res, body } = result
  if (isPOReceiveClaimUnavailable(res.status, body)) {
    return { released: false, supported: false }
  }
  if (!res.ok || body?.error) {
    throw poReceiveClaimError(body?.error || `${res.status} ${res.statusText}`, { status: res.status })
  }
  return { released: Boolean(body?.data?.released), supported: true }
}

/**
 * Renews the caller's live receive claim (heartbeat for long receives).
 * Idempotent and silent when the endpoint is unavailable.
 */
async function renewPurchaseOrderReceive(poId) {
  const id = String(poId || '').trim()
  if (!id) return { renewed: false, supported: false }

  let result
  try {
    result = await postPOReceiveClaim(id, 'renew')
  } catch {
    return { renewed: false, supported: false }
  }

  const { res, body } = result
  if (isPOReceiveClaimUnavailable(res.status, body)) {
    return { renewed: false, supported: false }
  }
  if (!res.ok || body?.error) {
    throw poReceiveClaimError(body?.error || `${res.status} ${res.statusText}`, { status: res.status })
  }
  return { renewed: Boolean(body?.data?.renewed), supported: true }
}

async function createStockPartWithOpening(options = {}) {
  if (getActiveDbProvider() !== 'd1') {
    const err = new Error('Atomic part creation requires D1')
    err.code = 'ATOMIC_UNSUPPORTED'
    throw err
  }
  const token = getAuthToken()
  const headers = { 'Content-Type': 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  const res = await fetch('/api/d1/stock-part-create', {
    method: 'POST',
    headers,
    body: JSON.stringify(options),
  })
  let body = null
  try { body = await res.json() } catch {}
  if (!res.ok || !body?.data) {
    const err = new Error(body?.error || `Atomic part create failed (${res.status})`)
    err.status = res.status
    if (body?.code) err.code = body.code
    throw err
  }
  return body
}

async function updateStockTxnAtomic(options = {}) {
  // Supabase is a development-only fallback and has no atomic batch, so the
  // caller must keep using the legacy CAS + ledger sequence there.
  if (getActiveDbProvider() !== 'd1') {
    const err = new Error('Atomic stock transaction updates require D1')
    err.code = 'ATOMIC_UNSUPPORTED'
    throw err
  }
  const token = getAuthToken()
  const headers = { 'Content-Type': 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  const res = await fetch('/api/d1/stock-txn-update', {
    method: 'POST',
    headers,
    body: JSON.stringify(options),
  })
  let body = null
  try { body = await res.json() } catch {}
  if (!res.ok || !body?.data) {
    const err = new Error(body?.error || `Atomic stock update failed (${res.status})`)
    err.status = res.status
    if (body?.code) err.code = body.code
    throw err
  }
  return body
}

async function updateStockTxnAtomicMulti(options = {}) {
  if (getActiveDbProvider() !== 'd1') {
    const err = new Error('Atomic multi-part stock transaction updates require D1')
    err.code = 'ATOMIC_UNSUPPORTED'
    throw err
  }
  const token = getAuthToken()
  const headers = { 'Content-Type': 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  const res = await fetch('/api/d1/stock-txn-update-multi', {
    method: 'POST',
    headers,
    body: JSON.stringify(options),
  })
  let body = null
  try { body = await res.json() } catch {}
  if (!res.ok || !Array.isArray(body?.data)) {
    const err = new Error(body?.error || `Atomic multi-part stock update failed (${res.status})`)
    err.status = res.status
    if (body?.code) err.code = body.code
    throw err
  }
  return body
}

async function updateStockTxnAtomicDelete(options = {}) {
  // Supabase is a development-only fallback and has no atomic batch, so the
  // caller must keep using the legacy CAS + ledger delete sequence there.
  if (getActiveDbProvider() !== 'd1') {
    const err = new Error('Atomic stock transaction deletes require D1')
    err.code = 'ATOMIC_UNSUPPORTED'
    throw err
  }
  const token = getAuthToken()
  const headers = { 'Content-Type': 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  const res = await fetch('/api/d1/stock-txn-delete', {
    method: 'POST',
    headers,
    body: JSON.stringify(options),
  })
  let body = null
  try { body = await res.json() } catch {}
  if (!res.ok || !body?.data) {
    const err = new Error(body?.error || `Atomic stock delete failed (${res.status})`)
    err.status = res.status
    throw err
  }
  return body
}

async function postStockTxnMarker(options = {}) {
  // The marker endpoint owns Part_ID link/detach and safe marker deletes; the
  // generic query API rejects those writes on D1.
  if (getActiveDbProvider() !== 'd1') {
    const err = new Error('Stock transaction marker operations require D1')
    err.code = 'ATOMIC_UNSUPPORTED'
    throw err
  }
  const token = getAuthToken()
  const headers = { 'Content-Type': 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  const res = await fetch('/api/d1/stock-txn-marker', {
    method: 'POST',
    headers,
    body: JSON.stringify(options),
  })
  let body = null
  try { body = await res.json() } catch {}
  if (!res.ok || body?.error) {
    const err = new Error(body?.error || `Stock marker operation failed (${res.status})`)
    err.status = res.status
    if (body?.code) err.code = body.code
    throw err
  }
  return body
}

const STOCK_TXN_MARKER_FIELDS = new Set(['Part_ID', 'expectedPartId'])
function isStockTxnMarkerPayload(item) {
  if (!item || typeof item !== 'object') return false
  const keys = Object.keys(item)
  if (!keys.includes('Part_ID') || item.Part_ID === undefined) return false
  return keys.every((key) => STOCK_TXN_MARKER_FIELDS.has(key))
}

export const SparePartAPI = {
  ...createEntityClient('spareparts'),
  createStockPartWithOpening,
  updateStockCas: updateSparePartStockCas,
  updateStockTxnAtomic,
  updateStockTxnAtomicMulti,
  updateStockTxnAtomicDelete,
}
const rawAuditLogClient = createEntityClient('auditlogs')
async function appendAuditLogViaD1(item = {}) {
  const token = getAuthToken()
  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }
  const res = await fetch('/api/d1/audit-log', {
    method: 'POST',
    headers,
    body: JSON.stringify(item || {}),
  })
  let json = null
  try { json = await res.json() } catch {}
  if (!res.ok || json?.error) {
    throw new Error(json?.error || `${res.status} ${res.statusText}`)
  }
  return json?.data ?? json
}
export const AuditLogAPI = {
  ...rawAuditLogClient,
  create: (item) => getActiveDbProvider() === 'd1'
    ? appendAuditLogViaD1(item)
    : rawAuditLogClient.create(item),
}
export const PurchaseOrderAPI   = {
  ...createEntityClient('purchaseorders'),
  claimReceive: claimPurchaseOrderReceive,
  releaseReceive: releasePurchaseOrderReceive,
  renewReceive: renewPurchaseOrderReceive,
}
/* D1's stocktransactions schema has no `created_date`, `Date`, `MC`, or
 * `Machine_MC` columns. The movement builders still emit them for Supabase, so
 * strip them at the client boundary to avoid a 500 (`no such column`) on every
 * insert, while keeping Supabase payloads and the public API shape unchanged. */
// `stocktransactions` has no `updated_at` column on D1 either, so the generic
// update must not stamp one (it would cost a 500 + retry on every edit).
const stockTxnClient = createEntityClient('stocktransactions', { omitUpdatedAtOnUpdate: true })
const D1_UNSUPPORTED_STOCK_TXN_FIELDS = ['created_date', 'Date', 'MC', 'Machine_MC']

function stripD1UnsupportedStockTxnFields(item) {
  if (getActiveDbProvider() !== 'd1' || !item) return item
  const clean = { ...item }
  for (const key of D1_UNSUPPORTED_STOCK_TXN_FIELDS) delete clean[key]
  return clean
}

export const StockTxnAPI = {
  ...stockTxnClient,
  create: (item) => stockTxnClient.create(stripD1UnsupportedStockTxnFields(item)),
  update: (id, item) => {
    const clean = stripD1UnsupportedStockTxnFields(item)
    if (getActiveDbProvider() === 'd1' && isStockTxnMarkerPayload(clean)) {
      const payload = { id, partId: clean.Part_ID }
      if (Object.prototype.hasOwnProperty.call(clean, 'expectedPartId')) {
        payload.expectedPartId = clean.expectedPartId
      }
      return postStockTxnMarker(payload).then((res) => res.data)
    }
    return stockTxnClient.update(id, clean)
  },
  delete: (id) => {
    if (getActiveDbProvider() !== 'd1') return stockTxnClient.delete(id)
    return postStockTxnMarker({ id }).then((res) => res.data)
  },
}
export const AppConfigAPI       = createEntityClient('appconfigs')
export const UserAPI            = createEntityClient('users')
export const RepairRequestAPI   = createEntityClient('repair_requests')
export const DesignBomAPI       = createEntityClient('design_bom')

/* ── Needle Stock & Grade Entities (needle_grade_latest_v16) ── */
/**
 * Needle-set quantity resolver.
 * Records coming from the cloud only carry `Quantity`; records held in app
 * state carry both `quantity` (edited) and `Quantity` (as loaded). The edited
 * lowercase value must win, otherwise stock transactions silently keep the old
 * balance.
 */
function parseNeedleQuantity(item = {}) {
  const raw = item.quantity !== undefined && item.quantity !== null && item.quantity !== ''
    ? item.quantity
    : item.Quantity
  const n = parseInt(raw, 10)
  return Number.isFinite(n) && n >= 0 ? n : 0
}

export function parseNeedleImages(raw) {
  if (Array.isArray(raw)) return raw
  if (!raw) return []
  if (typeof raw === 'object') return [raw]
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed) return []
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed)
        if (Array.isArray(parsed)) return parsed
        if (parsed && typeof parsed === 'object') return [parsed]
      } catch {}
    }
    if (trimmed.includes(',') || trimmed.includes('\n')) {
      return trimmed.split(/[,\n]+/).map((s) => s.trim()).filter(Boolean)
    }
    return [trimmed]
  }
  return []
}

export function normalizeNeedleSet(item = {}) {
  const setId = item.id || item.Set_ID || item.setId || `NS-${Date.now()}`
  const images = parseNeedleImages(resolveNeedleImageSource(item))

  return {
    ...item,
    id: setId,
    setId,
    Set_ID: setId,
    ...resolveNeedleSetMachine(item),
    ...resolveNeedleSetGrade(item),
    // `quantity` (lowercase) is the value the app edits; `Quantity` is the DB
    // column copied along in spreads. Prefer the edited value, otherwise a
    // stock-out would write the old balance back.
    quantity: parseNeedleQuantity(item),
    Quantity: parseNeedleQuantity(item),
    ...resolveNeedleSetDates(item),
    images,
    Image_URLs: images,
    ...resolveNeedleSetPlace(item),
  }
}

export function normalizeNeedleLog(log = {}) {
  const logId = log.id || log.Log_ID || log.logId || `LOG-${Date.now()}`
  const images = parseNeedleImages(resolveNeedleImageSource(log))
  const rawTracks = [log.tracksRequested, log.Tracks_Requested, log.tracks_requested].find(
    (v) => v !== undefined && v !== null && String(v).trim() !== ''
  )
  let tracksRequested = null
  if (rawTracks && typeof rawTracks === 'object' && !Array.isArray(rawTracks)) {
    tracksRequested = rawTracks
  } else if (typeof rawTracks === 'string') {
    const trimmed = rawTracks.trim()
    if (trimmed) {
      try {
        const parsed = JSON.parse(trimmed)
        tracksRequested = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
      } catch {
        tracksRequested = null
      }
    }
  }

  const rawQty = [log.Quantity, log.quantity].find((v) => v !== undefined && v !== null && String(v).trim() !== '')
  const rawBal = [log.Balance_After, log.balanceAfter].find((v) => v !== undefined && v !== null && String(v).trim() !== '')
  const requestId = log.requestId || log.Request_ID || log.request_id
  const requestNo = log.requestNo || log.Request_No || log.request_no
  const shift = log.shift || log.Shift
  const issuerName = log.issuerName || log.Issuer_Name || log.issuer_name
  const hasTracks = tracksRequested !== null

  return {
    ...log,
    id: logId,
    logId,
    Log_ID: logId,
    ...resolveNeedleLogHead(log),
    quantity: parseInt(rawQty, 10) || 0,
    ...resolveNeedleLogMeta(log),
    balanceAfter: parseInt(rawBal, 10) || 0,
    ...resolveNeedleLogStock(log),
    ...(requestId ? { requestId } : {}),
    ...(requestNo ? { requestNo } : {}),
    ...(shift ? { shift } : {}),
    ...(issuerName ? { issuerName } : {}),
    ...(hasTracks ? { tracksRequested } : {}),
    images,
    Image_URLs: images,
    createdAt: log.created_at || log.Created_At || log.createdAt || new Date().toISOString(),
  }
}

function buildNeedleSetRow(norm) {
  return {
    id: norm.id,
    Set_ID: norm.id,
    Machine_Type: norm.machineType,
    Gauge: norm.gauge,
    Machine_ID: norm.machineId,
    Brand: norm.brand,
    Needle_Model: norm.needleModel,
    Grade: norm.grade,
    Condition_Detail: norm.conditionDetail,
    Status: norm.status,
    Quantity: norm.quantity,
    Date_Recorded: norm.dateRecorded,
    Inspector: norm.inspector,
    Remarks: norm.remarks,
    Image_URLs: norm.images,
    Location: norm.location,
  }
}

// Records written to the appconfigs blob while the dedicated table was absent
// must not vanish once the table gains its first row. Migrate them into the
// table exactly once (marker-gated, matching every identifier the row may be
// keyed by) and then let the table stay authoritative: a row that is missing
// from the table afterwards was deleted on purpose and must never be
// resurrected from a stale blob mirror.
const NEEDLE_LEGACY_MIGRATION_KEYS = {
  needle_sets: 'needle_sets_legacy_migrated',
  needle_history_logs: 'needle_history_logs_legacy_migrated',
}

async function isLegacyMigrationDone(kind) {
  const key = NEEDLE_LEGACY_MIGRATION_KEYS[kind] || `${kind}_legacy_migrated`
  try {
    // Strict read: a cloud error must NOT look like "marker absent" (which
    // would re-run the migration against an unreadable blob and then mark it
    // done on top of the failure). A failed read is treated as "not done",
    // so the migration is retried later instead of being trusted.
    const value = await getSystemConfig(key, { defaultValue: false, throwOnCloudError: true })
    if (value === true || value === 1) return true
    if (typeof value === 'string') return value.trim().toLowerCase() === 'true' || value.trim() === '1'
    return false
  } catch {
    return false
  }
}

async function markLegacyMigrationDone(kind) {
  const key = NEEDLE_LEGACY_MIGRATION_KEYS[kind] || `${kind}_legacy_migrated`
  try {
    await saveSystemConfig(key, true)
  } catch (err) {
    console.warn(`[needle] Could not persist ${key} marker:`, err?.message || err)
  }
}

function legacyKeys(row, extraKeys = []) {
  const values = [row?.id, ...extraKeys.map((key) => row?.[key])]
  return [...new Set(values.map((value) => String(value ?? '').trim()).filter(Boolean))]
}

function needleSetKeys(row) {
  return legacyKeys(row, ['Set_ID', 'setId', 'set_id'])
}

function needleLogKeys(row) {
  return legacyKeys(row, ['Log_ID', 'logId', 'log_id'])
}

// The localStorage cache holds the last-known-good blob copy. When a strict
// blob read fails, this fallback keeps blob-only rows (and the extra fields on
// migrated history logs that never live in the core table row) from being
// dropped by the mirror writers that rebuild the blob from list().
function readCachedBlobRows(localCacheKey) {
  if (typeof localStorage === 'undefined') return []
  try {
    const raw = localStorage.getItem(localCacheKey)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

async function mergeLegacyNeedleSets(tableRows) {
  if (await isLegacyMigrationDone('needle_sets')) return tableRows
  const blobSets = await getSystemConfig('needle_sets', {
    legacyWorkOrderId: 'SYS_NEEDLE_SETS',
    localCacheKey: 'textileops_tbl_needle_sets',
    defaultValue: [],
    throwOnCloudError: true,
  }).catch(() => undefined)

  const tableKeys = new Set()
  for (const row of tableRows) for (const key of needleSetKeys(row)) tableKeys.add(key)

  // Unknown blob state (strict read failed): preserve the cached blob-only rows
  // for the mirror writers, but do not upsert into the table and do not mark
  // the migration — a later successful read must still be able to migrate.
  if (!Array.isArray(blobSets)) {
    const cachedRows = readCachedBlobRows('textileops_tbl_needle_sets')
    const cachedBlobOnly = cachedRows.filter((row) => {
      const keys = needleSetKeys(row)
      return keys.length > 0 && keys.every((key) => !tableKeys.has(key))
    })
    return [...tableRows, ...cachedBlobOnly]
  }

  const blobOnly = blobSets.filter((row) => {
    const keys = needleSetKeys(row)
    return keys.length > 0 && keys.every((key) => !tableKeys.has(key))
  })

  let migrated = true
  if (blobOnly.length > 0) {
    try {
      // d1Client (and supabase-js) resolve `{ error }` instead of rejecting, so
      // the result must be inspected: a failed upsert may not write the marker,
      // or the blob rows would never be migrated again.
      const { error } = await db.from('needle_sets').upsert(
        blobOnly.map((row) => {
          const payload = buildNeedleSetRow(normalizeNeedleSet(row))
          // Keep the blob's version token: a caller that CASes on the version
          // it read from the blob must still match right after this migration.
          const version = row?.updated_at || row?.Updated_At || row?.updatedAt
          if (version) payload.updated_at = version
          return payload
        }),
        { onConflict: 'id' }
      )
      if (error) throw error
    } catch (err) {
      migrated = false
      console.warn('[NeedleSetAPI] Legacy blob migration failed; keeping merged rows:', err?.message || err)
    }
  }
  if (migrated) await markLegacyMigrationDone('needle_sets')
  return [...tableRows, ...blobOnly]
}

async function removeLegacyRowsFromBlob(kind, removedIds, legacyWorkOrderId) {
  const ids = new Set((Array.isArray(removedIds) ? removedIds : []).map((value) => String(value ?? '').trim()).filter(Boolean))
  if (ids.size === 0) return
  const keysOf = kind === 'needle_history_logs' ? needleLogKeys : needleSetKeys
  const localCacheKey = kind === 'needle_history_logs' ? 'textileops_tbl_needle_history_logs' : 'textileops_tbl_needle_sets'
  const current = await getSystemConfig(kind, {
    legacyWorkOrderId,
    localCacheKey,
    defaultValue: null,
  }).catch(() => null)
  if (!Array.isArray(current)) return
  const remaining = current.filter((row) => !keysOf(row).some((key) => ids.has(key)))
  if (remaining.length === current.length) return
  await saveSystemConfig(kind, remaining, { legacyWorkOrderId, localCacheKey })
}

// A row created before the dedicated table can be keyed by the table UUID in one
// store and by its Set_ID/Log_ID in the other. Deleting by the caller's id alone
// leaves the other store's copy behind, where a later legacy migration would
// resurrect it, so resolve the row's full identity from the table first.
async function loadNeedleSetIdentityKeys(id) {
  try {
    for (const column of ['id', 'Set_ID']) {
      const res = await db.from('needle_sets').select('id, Set_ID').eq(column, id).maybeSingle()
      if (res?.data) {
        const keys = needleSetKeys(res.data)
        if (keys.length > 0) return keys
      }
    }
  } catch {
    // Probe failure: fall back to the caller's id so the delete still proceeds.
  }
  return [String(id)]
}

async function loadNeedleLogIdentityKeys(id) {
  try {
    for (const column of ['id', 'Log_ID']) {
      const res = await db.from('needle_history_logs').select('id, Log_ID, Set_ID').eq(column, id).maybeSingle()
      if (res?.data) {
        const keys = needleLogKeys(res.data)
        if (keys.length > 0) return keys
      }
    }
  } catch {
    // Probe failure: fall back to the caller's id so the delete still proceeds.
  }
  return [String(id)]
}

async function mirrorNeedleSetToConfig(id, norm) {
  const list = await NeedleSetAPI.list()
  const updated = list.map((s) => (s.id === id || s.setId === id || s.Set_ID === id ? norm : s))
  try { localStorage.setItem('textileops_tbl_needle_sets', JSON.stringify(updated)) } catch {}
  await saveSystemConfig('needle_sets', updated, {
    legacyWorkOrderId: 'SYS_NEEDLE_SETS',
    localCacheKey: 'textileops_tbl_needle_sets',
  })
}

const rawNeedleSetClient = createEntityClient('needle_sets')
const rawNeedleHistoryClient = createEntityClient('needle_history_logs')
export const NeedleConfigAPI = createEntityClient('needle_configs')

export const NeedleSetAPI = {
  ...rawNeedleSetClient,
  list: async () => {
    let tableSucceededEmpty = false
    // 1. Try dedicated table needle_sets in Supabase / D1
    try {
      const { data, error } = await db.from('needle_sets').select('*')
      if (error && shouldPropagateListError(error)) throw error
      if (!error && Array.isArray(data)) {
        // An empty table is still a migration trigger: legacy blob rows must
        // reach the table (where they can be edited/deleted safely) instead of
        // living only in the blob. Once the marker exists this returns [] and
        // the table stays authoritative.
        const merged = await mergeLegacyNeedleSets(data)
        if (merged.length > 0) {
          try {
            localStorage.setItem('textileops_tbl_needle_sets', JSON.stringify(merged))
            localStorage.setItem('txops_needle_sets_initialized', '1')
          } catch {}
          return merged.map(normalizeNeedleSet)
        }
        tableSucceededEmpty = true
      }
    } catch (e) {
      if (shouldPropagateListError(e)) throw e
    }

    // 2. Fallback to Supabase appconfigs cloud key-value store
    const cloudSets = await getSystemConfig('needle_sets', {
      legacyWorkOrderId: 'SYS_NEEDLE_SETS',
      localCacheKey: 'textileops_tbl_needle_sets',
      defaultValue: null,
    })

    if (tableSucceededEmpty && (await isLegacyMigrationDone('needle_sets'))) {
      // The table is authoritative once legacy data has been migrated: an
      // empty table means every set was deleted, not that the blob is the
      // source of truth again.
      return []
    }

    if (Array.isArray(cloudSets)) {
      if (tableSucceededEmpty && cloudSets.length === 0) return []
      return cloudSets.map(normalizeNeedleSet)
    }

    // A failed table read must never fall through to bundled sample data (or
    // seed that sample data back over the legacy blob).
    if (!tableSucceededEmpty) return []

    const alreadyInitialized = (() => {
      try {
        if (localStorage.getItem('txops_needle_sets_initialized') === '1') return true
      } catch {}
      return Boolean(cloudSets && typeof cloudSets === 'object' && cloudSets._notice)
    })()

    if (tableSucceededEmpty && alreadyInitialized) {
      return []
    }

    // 3. Fallback to bundled initialNeedleSets and seed to Supabase in background
    const defaultList = (initialNeedleSets || []).map(normalizeNeedleSet)
    try { localStorage.setItem('txops_needle_sets_initialized', '1') } catch {}
    saveSystemConfig('needle_sets', defaultList, {
      legacyWorkOrderId: 'SYS_NEEDLE_SETS',
      localCacheKey: 'textileops_tbl_needle_sets',
    }).catch(() => {})

    return defaultList
  },
  getById: async (id) => {
    try {
      const { data, error } = await db.from('needle_sets').select('*').eq('id', id).maybeSingle()
      if (!error && data) return normalizeNeedleSet(data)
    } catch {}

    const list = await NeedleSetAPI.list()
    return list.find((s) => s.id === id || s.setId === id || s.Set_ID === id) || null
  },
  create: async (item) => {
    const norm = normalizeNeedleSet(item)
    const payload = buildNeedleSetRow(norm)

    try {
      const res = await db.from('needle_sets').insert([payload])
      assertCloudMutationResult(res, { allowSchemaFallback: true })
    } catch (e) {
      rethrowUnlessSchemaFallback(e, true)
    }

    try {
      const list = await NeedleSetAPI.list()
      const updated = [norm, ...list.filter((s) => s.id !== norm.id)]
      await saveSystemConfig('needle_sets', updated, {
        legacyWorkOrderId: 'SYS_NEEDLE_SETS',
        localCacheKey: 'textileops_tbl_needle_sets',
      })
    } catch (mirrorErr) {
      console.warn('[NeedleSetAPI] Legacy needle-set mirror failed; the table row is authoritative:', mirrorErr?.message || mirrorErr)
    }
    return norm
  },
  update: async (id, item) => {
    const norm = normalizeNeedleSet({ ...item, id })
    const payload = { ...buildNeedleSetRow(norm), updated_at: new Date().toISOString() }

    let usedConfigFallback = false
    try {
      const q1 = db.from('needle_sets').update(payload).eq('id', id)
      const res = typeof q1?.select === 'function' ? await q1.select() : await q1
      assertCloudMutationResult(res, { allowSchemaFallback: false })
      const hasRow1 = Array.isArray(res?.data) ? res.data.length > 0 : Boolean(res?.data)
      if (!hasRow1) {
        const q2 = db.from('needle_sets').update(payload).eq('Set_ID', id)
        const res2 = typeof q2?.select === 'function' ? await q2.select() : await q2
        assertCloudMutationResult(res2, { allowSchemaFallback: false })
        const hasRow2 = Array.isArray(res2?.data) ? res2.data.length > 0 : Boolean(res2?.data)
        if (!hasRow2) {
          throw new Error(`ไม่พบชุดเข็ม ${id} ในระบบ (อาจถูกลบไปแล้ว)`)
        }
      }
    } catch (e) {
      rethrowUnlessSchemaFallback(e, true)
      usedConfigFallback = true
      console.warn('[NeedleSetAPI] Table update failed, falling back to sys config:', e)
    }

    const list = await NeedleSetAPI.list()
    if (usedConfigFallback && !list.some((s) => s.id === id || s.setId === id || s.Set_ID === id)) {
      throw new Error(`ไม่พบชุดเข็ม ${id} ในระบบ (อาจถูกลบไปแล้ว)`)
    }
    const updated = list.map((s) => (s.id === id || s.setId === id || s.Set_ID === id ? norm : s))
    try { localStorage.setItem('textileops_tbl_needle_sets', JSON.stringify(updated)) } catch {}
    await saveSystemConfig('needle_sets', updated, {
      legacyWorkOrderId: 'SYS_NEEDLE_SETS',
      localCacheKey: 'textileops_tbl_needle_sets',
    })
    return norm
  },
  // Compare-and-set stock write: the update only lands when the row still holds
  // the quantity the caller read, so two devices issuing stock concurrently can
  // never both win (the loser must re-read instead of overwriting).
  updateStockCas: async ({ id, expectedQty, nextQty, fields = {}, expectedUpdatedAt } = {}) => {
    // `nextQty == null` means "leave the live Quantity alone" (a grade/condition
    // edit): guarding Quantity there would reject a legitimate edit just
    // because a colleague issued needles meanwhile.
    const preserveStock = nextQty === null || nextQty === undefined
    const expected = Number(expectedQty)
    const next = preserveStock ? null : Number(nextQty)
    const targetId = String(id ?? '').trim()
    if (!targetId) throw new Error('ไม่พบรหัสชุดเข็มที่ต้องการบันทึก')
    if (!preserveStock && (!Number.isInteger(expected) || !Number.isInteger(next))) {
      throw new Error('ข้อมูลจำนวนสต็อกไม่ถูกต้อง')
    }
    if (!preserveStock && next < 0) throw new Error('ข้อมูลจำนวนสต็อกไม่ถูกต้อง')
    const norm = normalizeNeedleSet(preserveStock ? { ...fields, id: targetId } : { ...fields, id: targetId, quantity: next })
    const payload = { ...buildNeedleSetRow(norm), updated_at: new Date().toISOString() }
    if (preserveStock) {
      delete payload.Quantity
      // Status is derived from the live stock: writing the caller's snapshot
      // back would restore a stale status a colleague's issue already moved.
      delete payload.Status
    }
    const touchedRow = (res) => (Array.isArray(res?.data) ? res.data.length > 0 : Boolean(res?.data))
    const conflictError = () => {
      const err = new Error(
        preserveStock
          ? 'ข้อมูลชุดเข็มถูกแก้ไขโดยผู้ใช้อื่นระหว่างบันทึก กรุณาตรวจสอบข้อมูลล่าสุดแล้วทำรายการใหม่'
          : 'สต็อกชุดเข็มถูกแก้ไขโดยผู้ใช้อื่นระหว่างบันทึก กรุณาตรวจสอบยอดล่าสุดแล้วทำรายการใหม่'
      )
      err.code = 'NEEDLE_STOCK_CONFLICT'
      return err
    }
    // A grade/condition-only save does not touch Quantity, but it still rewrites
    // the metadata: guard on the row version the caller read so a concurrent
    // grade/remark edit is not silently reverted.
    const versionFilter = expectedUpdatedAt ? String(expectedUpdatedAt) : ''
    let updatedRow = null
    const runGuarded = async (column) => {
      let base = db.from('needle_sets').update(payload).eq(column, targetId)
      if (versionFilter) base = base.eq('updated_at', versionFilter)
      const q = preserveStock ? base : base.eq('Quantity', expected)
      const res = typeof q?.select === 'function' ? await q.select() : await q
      if (!updatedRow && touchedRow(res)) updatedRow = Array.isArray(res.data) ? res.data[0] : res.data
      return res
    }
    // Distinguishes "the row is gone" (legacy/blob-only: let the absolute
    // update path report or migrate it) from "another writer moved the stock"
    // (a real conflict the caller must surface).
    const rowExistsInTable = async () => {
      for (const column of ['id', 'Set_ID']) {
        try {
          const probe = db.from('needle_sets').select('id').eq(column, targetId)
          const res = typeof probe?.maybeSingle === 'function' ? await probe.maybeSingle() : await probe
          if (res?.data) return true
        } catch {
          return true
        }
      }
      return false
    }

    let schemaFallback = false
    let missingRow = false
    try {
      const res1 = await runGuarded('id')
      if (!assertCloudMutationResult(res1, { allowSchemaFallback: true })) {
        schemaFallback = true
      } else if (!touchedRow(res1)) {
        // Legacy/imported rows may be keyed by Set_ID instead of id.
        const res2 = await runGuarded('Set_ID')
        if (!assertCloudMutationResult(res2, { allowSchemaFallback: true })) {
          schemaFallback = true
        } else if (!touchedRow(res2)) {
          if (await rowExistsInTable()) throw conflictError()
          missingRow = true
        }
      }
    } catch (err) {
      if (err?.code === 'NEEDLE_STOCK_CONFLICT') throw err
      rethrowUnlessSchemaFallback(err, true)
      schemaFallback = true
    }

    if (schemaFallback || missingRow) {
      // A missing table row may still be a legacy row that only lives in the
      // blob mirror: the list shows it, so editing it there beats reporting a
      // visible row as deleted.
      let blobVisible = false
      if (missingRow) {
        blobVisible = (await NeedleSetAPI.list()).some((s) => needleSetKeys(s).includes(targetId))
      }
      if (!blobVisible) {
        // No dedicated table to CAS against (blob-only deployment) or the row is
        // gone from both stores: fall back to the absolute update that owns the
        // mirror and raises the proper "not found" for a deleted row.
        return NeedleSetAPI.update(targetId, preserveStock ? { ...fields, id: targetId } : { ...fields, id: targetId, quantity: next })
      }
      // The list() above may have just migrated the blob row into the table with
      // its stale (pre-edit) quantity. Retry the guarded write so the edit lands
      // where every later read looks, instead of only in the blob mirror.
      let retryTouched = false
      try {
        const res3 = await runGuarded('id')
        retryTouched = assertCloudMutationResult(res3, { allowSchemaFallback: true }) && touchedRow(res3)
        if (!retryTouched) {
          const res4 = await runGuarded('Set_ID')
          retryTouched = assertCloudMutationResult(res4, { allowSchemaFallback: true }) && touchedRow(res4)
        }
      } catch (err) {
        rethrowUnlessSchemaFallback(err, true)
      }
      if (!retryTouched && (await rowExistsInTable())) {
        // The row is in the table now yet the guarded write still missed it:
        // another writer moved the stock between the list() and the retry.
        throw conflictError()
      }
      // Fall through: a touched retry carries the live row into the normal
      // success tail; a still-absent row (the migration failed) ends in the
      // NEEDLE_SET_NOT_MIGRATED reject at the tail below instead of an
      // unguarded blob mirror write two devices could silently unwind.
    }

    // A grade-only save leaves Quantity and Status as the database has them;
    // report those live values instead of the caller's stale snapshot, which
    // would restore a derived status (and a 0 for an absent quantity).
    const liveQuantity = parseInt(updatedRow?.Quantity ?? updatedRow?.quantity, 10)
    const liveStatus = updatedRow?.Status ?? updatedRow?.status
    let resultNorm = norm
    if (preserveStock) {
      if (Number.isFinite(liveQuantity)) {
        resultNorm = { ...resultNorm, quantity: liveQuantity, Quantity: liveQuantity }
      }
      if (liveStatus !== undefined && liveStatus !== null && String(liveStatus).trim() !== '') {
        resultNorm = { ...resultNorm, status: liveStatus, Status: liveStatus }
      }
    }
    // The caller's undo needs the version this write published.
    const liveUpdatedAt = updatedRow?.updated_at
    if (liveUpdatedAt) {
      resultNorm = { ...resultNorm, updated_at: liveUpdatedAt, updatedAt: liveUpdatedAt }
    }
    // A mirror failure must never undo a CONFIRMED save: when the guarded table
    // write touched a row the database already holds the stock change, so warn,
    // return the row and let the next read heal the blob. When no table write
    // touched anything (the missingRow fall-through whose legacy migration kept
    // failing) the blob mirror would be the only store — and it cannot guard the
    // quantity, so fail closed with a clear error instead of writing an unguarded
    // delta that a concurrent issue could silently overwrite.
    if (updatedRow) {
      try {
        await mirrorNeedleSetToConfig(targetId, resultNorm)
      } catch (err) {
        console.warn('[NeedleSetAPI] Stock saved but the offline mirror failed:', err?.message || err)
      }
    } else {
      const err = new Error('ชุดเข็มนี้ยังไม่ถูกย้ายเข้าตารางหลัก กรุณารีเฟรชแล้วลองใหม่')
      err.code = 'NEEDLE_SET_NOT_MIGRATED'
      throw err
    }
    return resultNorm
  },
  delete: async (id) => {
    // Resolve the row's full identity before deleting: a legacy copy may be
    // keyed by the table UUID in one store and by Set_ID in the other.
    const removedKeys = await loadNeedleSetIdentityKeys(id)

    // Drop the deleted row from the blob mirror BEFORE deleting the table row.
    // If the table delete ran first and the blob cleanup failed, a later list()
    // would see the row in the blob but not in the table and migrate it back in.
    await removeLegacyRowsFromBlob('needle_sets', removedKeys, 'SYS_NEEDLE_SETS')

    let tableDeleted = false
    try {
      const res = await db.from('needle_sets').delete().eq('id', id)
      assertCloudMutationResult(res, { allowSchemaFallback: true })
      tableDeleted = true
    } catch (e) {
      rethrowUnlessSchemaFallback(e, true)
    }

    try { localStorage.setItem('txops_needle_sets_initialized', '1') } catch {}
    const list = await NeedleSetAPI.list()
    const updated = list.filter((s) => (
      s.id !== id && s.setId !== id && s.Set_ID !== id
      && !needleSetKeys(s).some((k) => removedKeys.includes(k))
    ))
    try { localStorage.setItem('textileops_tbl_needle_sets', JSON.stringify(updated)) } catch {}
    if (tableDeleted && await isLegacyMigrationDone('needle_sets')) {
      // The table is authoritative once the legacy migration is done: the delete
      // has already removed the row from both stores, so the blob mirror must
      // keep only what removeLegacyRowsFromBlob left. Re-seeding it with the
      // merged table list here would re-materialize the legacy mirror the blob
      // was supposed to have dropped.
      return true
    }
    if (updated.length === 0) {
      await saveSystemConfig('needle_sets', [], {
        legacyWorkOrderId: 'SYS_NEEDLE_SETS',
        localCacheKey: 'textileops_tbl_needle_sets',
      }).catch(() => {})
    } else {
      await saveSystemConfig('needle_sets', updated, {
        legacyWorkOrderId: 'SYS_NEEDLE_SETS',
        localCacheKey: 'textileops_tbl_needle_sets',
      })
    }
    return true
  },
}

export function mergeNeedleLogExtras(dbRow = {}, extraRow = null) {
  if (!extraRow || typeof extraRow !== 'object') return dbRow
  const merged = { ...dbRow }
  const pickFirst = (a, b) => (a !== undefined && a !== null && String(a).trim() !== '' ? a : b)

  const movementType = pickFirst(dbRow.Movement_Type ?? dbRow.movementType, extraRow.Movement_Type ?? extraRow.movementType)
  const requestId = pickFirst(dbRow.Request_ID ?? dbRow.requestId ?? dbRow.request_id, extraRow.Request_ID ?? extraRow.requestId ?? extraRow.request_id)
  const requestNo = pickFirst(dbRow.Request_No ?? dbRow.requestNo ?? dbRow.request_no, extraRow.Request_No ?? extraRow.requestNo ?? extraRow.request_no)
  const shift = pickFirst(dbRow.Shift ?? dbRow.shift, extraRow.Shift ?? extraRow.shift)
  const issuerName = pickFirst(dbRow.Issuer_Name ?? dbRow.issuerName ?? dbRow.issuer_name, extraRow.Issuer_Name ?? extraRow.issuerName ?? extraRow.issuer_name)
  const tracksRequested = dbRow.Tracks_Requested ?? dbRow.tracksRequested ?? dbRow.tracks_requested ?? extraRow.Tracks_Requested ?? extraRow.tracksRequested ?? extraRow.tracks_requested

  if (movementType !== undefined && movementType !== '') {
    merged.Movement_Type = movementType
    merged.movementType = movementType
  }
  if (requestId !== undefined && requestId !== '') {
    merged.Request_ID = requestId
    merged.requestId = requestId
  }
  if (requestNo !== undefined && requestNo !== '') {
    merged.Request_No = requestNo
    merged.requestNo = requestNo
  }
  if (shift !== undefined && shift !== '') {
    merged.Shift = shift
    merged.shift = shift
  }
  if (issuerName !== undefined && issuerName !== '') {
    merged.Issuer_Name = issuerName
    merged.issuerName = issuerName
  }
  if (tracksRequested !== undefined && tracksRequested !== null && tracksRequested !== '') {
    merged.Tracks_Requested = tracksRequested
    merged.tracksRequested = tracksRequested
  }
  return merged
}

function buildNeedleHistoryCoreRow(norm) {
  return {
    id: norm.id,
    Log_ID: norm.id,
    Set_ID: norm.setId,
    Action_Type: norm.actionType,
    Old_Grade: norm.oldGrade,
    New_Grade: norm.newGrade,
    Condition_Detail: norm.conditionDetail,
    Quantity: norm.quantity,
    Date_Action: norm.dateAction,
    Technician: norm.technician,
    Remarks: norm.remarks,
    Image_URLs: norm.images,
    Target_Machine: norm.targetMachine,
    Source_From: norm.sourceFrom,
    Scrap_Reason: norm.scrapReason,
    Qty_Change: norm.qtyChange,
    Balance_After: norm.balanceAfter,
    Stock_Detail: norm.stockDetail,
    created_at: norm.createdAt || new Date().toISOString(),
  }
}

export const NeedleHistoryAPI = {
  ...rawNeedleHistoryClient,
  list: async () => {
    try {
      const { data, error } = await db
        .from('needle_history_logs')
        .select('*')
        .order('created_at', { ascending: false })
      if (error && shouldPropagateListError(error)) throw error
      // An empty table is still a migration trigger: legacy blob logs must
      // reach the table (where they can be edited/deleted safely) instead of
      // living only in the blob. Once the marker exists the table is
      // authoritative and an empty table means every log was deleted.
      if (!error && Array.isArray(data)) {
        const migrationDone = await isLegacyMigrationDone('needle_history_logs')
        let extraLogs = data.length > 0 || !migrationDone
          ? await getSystemConfig('needle_history_logs', {
            legacyWorkOrderId: 'SYS_NEEDLE_HISTORY_LOGS',
            localCacheKey: 'textileops_tbl_needle_history_logs',
            defaultValue: [],
            throwOnCloudError: true,
          }).catch(() => undefined)
          : []
        let blobStateUnknown = false
        if (extraLogs === undefined) {
          // Unknown blob state (strict read failed): fall back to the cached
          // blob copy for preservation only, so the extra fields that never
          // live in the core table row (Movement_Type / Request_ID / ...) are
          // not dropped by a mirror rewrite while the blob is unreadable.
          extraLogs = readCachedBlobRows('textileops_tbl_needle_history_logs')
          blobStateUnknown = true
        }
        const extrasById = new Map()
        const setExtra = (key, extra) => {
          const id = String(key ?? '').trim()
          if (id && !extrasById.has(id)) extrasById.set(id, extra)
        }
        for (const extra of (Array.isArray(extraLogs) ? extraLogs : [])) {
          for (const key of needleLogKeys(extra)) setExtra(key, extra)
        }
        const mergedTableRows = data.map((row) => {
          const extra = needleLogKeys(row).map((key) => extrasById.get(key)).find(Boolean) || null
          return mergeNeedleLogExtras(row, extra)
        })
        if (migrationDone) {
          // Skip the cache rewrite when the blob state is unknown: a degraded
          // list() must not overwrite the richer cached rows.
          if (!blobStateUnknown) {
            try { localStorage.setItem('textileops_tbl_needle_history_logs', JSON.stringify(mergedTableRows)) } catch {}
          }
          return mergedTableRows.map(normalizeNeedleLog)
        }
        const tableKeys = new Set()
        for (const row of data) for (const key of needleLogKeys(row)) tableKeys.add(key)
        const blobOnlyLogs = (Array.isArray(extraLogs) ? extraLogs : []).filter((extra) => {
          const keys = needleLogKeys(extra)
          return keys.length > 0 && keys.every((key) => !tableKeys.has(key))
        })
        if (blobStateUnknown) {
          // Keep the cached blob-only logs in the returned list so mirror
          // writers rebuild the blob without dropping them, but do not upsert
          // and do not write the marker — a later successful read still migrates.
          return [...mergedTableRows, ...blobOnlyLogs].map(normalizeNeedleLog)
        }
        let migrated = true
        if (blobOnlyLogs.length > 0) {
          try {
            // Same contract as the needle-set migration: a resolved `{ error }`
            // is a failed upsert and must not write the done marker.
            const { error } = await db.from('needle_history_logs').upsert(
              blobOnlyLogs.map((log) => buildNeedleHistoryCoreRow(normalizeNeedleLog(log))),
              { onConflict: 'id' }
            )
            if (error) throw error
          } catch (err) {
            migrated = false
            console.warn('[NeedleHistoryAPI] Legacy blob migration failed; keeping merged rows:', err?.message || err)
          }
        }
        if (migrated) await markLegacyMigrationDone('needle_history_logs')
        const mergedRows = [...mergedTableRows, ...blobOnlyLogs]
        try { localStorage.setItem('textileops_tbl_needle_history_logs', JSON.stringify(mergedRows)) } catch {}
        return mergedRows.map(normalizeNeedleLog)
      }
    } catch (e) {
      if (shouldPropagateListError(e)) throw e
    }

    const cloudLogs = await getSystemConfig('needle_history_logs', {
      legacyWorkOrderId: 'SYS_NEEDLE_HISTORY_LOGS',
      localCacheKey: 'textileops_tbl_needle_history_logs',
      defaultValue: [],
    })

    return (cloudLogs || []).map(normalizeNeedleLog)
  },
  create: async (log) => {
    const norm = normalizeNeedleLog(log)
    const payload = {
      id: norm.id,
      Log_ID: norm.id,
      Set_ID: norm.setId,
      Action_Type: norm.actionType,
      Movement_Type: norm.movementType,
      Old_Grade: norm.oldGrade,
      New_Grade: norm.newGrade,
      Condition_Detail: norm.conditionDetail,
      Quantity: norm.quantity,
      Date_Action: norm.dateAction,
      Technician: norm.technician,
      Remarks: norm.remarks,
      Image_URLs: norm.images,
      Target_Machine: norm.targetMachine,
      Source_From: norm.sourceFrom,
      Scrap_Reason: norm.scrapReason,
      Qty_Change: norm.qtyChange,
      Balance_After: norm.balanceAfter,
      Stock_Detail: norm.stockDetail,
      Request_ID: norm.requestId,
      Request_No: norm.requestNo,
      Shift: norm.shift,
      Issuer_Name: norm.issuerName,
      Tracks_Requested: norm.tracksRequested,
      created_at: norm.createdAt || new Date().toISOString(),
    }

    // D1's needle_history_logs has no Movement_Type / Request_* / Shift /
    // Issuer / Tracks columns; the extra fields live in the blob mirror. Send
    // the core row directly instead of burning one 500 per unsupported column.
    const insertPayload = getActiveDbProvider() === 'd1' ? buildNeedleHistoryCoreRow(norm) : payload

    let insertedToTable = false
    try {
      const res = await db.from('needle_history_logs').insert([insertPayload])
      insertedToTable = assertCloudMutationResult(res, { allowSchemaFallback: false }) === true
    } catch (e) {
      if (isMissingSchemaOrTableError(e)) {
        try {
          const corePayload = buildNeedleHistoryCoreRow(norm)
          const coreRes = await db.from('needle_history_logs').insert([corePayload])
          insertedToTable = assertCloudMutationResult(coreRes, { allowSchemaFallback: true }) === true
        } catch (fallbackErr) {
          rethrowUnlessSchemaFallback(fallbackErr, true)
          console.warn('[NeedleHistoryAPI] Fallback core insert failed:', fallbackErr)
        }
      } else {
        rethrowUnlessSchemaFallback(e, true)
        console.warn('[NeedleHistoryAPI] Table insert failed, falling back to sys config:', e)
      }
    }

    let previousLocalCache = null
    try {
      previousLocalCache = typeof localStorage !== 'undefined'
        ? localStorage.getItem('textileops_tbl_needle_history_logs')
        : null
    } catch {}

    try {
      const currentLogs = await NeedleHistoryAPI.list()
      const updated = [norm, ...currentLogs.filter((l) => l.id !== norm.id && l.logId !== norm.id)]
      try { localStorage.setItem('textileops_tbl_needle_history_logs', JSON.stringify(updated)) } catch {}
      await saveSystemConfig('needle_history_logs', updated, {
        legacyWorkOrderId: 'SYS_NEEDLE_HISTORY_LOGS',
        localCacheKey: 'textileops_tbl_needle_history_logs',
      })
      return norm
    } catch (postInsertErr) {
      // The history row is inserted before the appconfig/local mirror. If that
      // mirror write fails, callers roll back the needle set — so the ledger
      // row must be removed too or it becomes an orphan.
      let rollbackFailed = false
      if (insertedToTable) {
        try {
          const rollbackRes = await db.from('needle_history_logs').delete().eq('id', norm.id)
          assertCloudMutationResult(rollbackRes, { allowSchemaFallback: true })
        } catch (rollbackErr) {
          rollbackFailed = true
          console.warn('[NeedleHistoryAPI] Failed to roll back inserted history row:', rollbackErr)
        }
      }

      try {
        if (previousLocalCache === null) {
          localStorage.removeItem('textileops_tbl_needle_history_logs')
        } else {
          localStorage.setItem('textileops_tbl_needle_history_logs', previousLocalCache)
        }
      } catch {}

      if (rollbackFailed && postInsertErr && typeof postInsertErr === 'object') {
        try { postInsertErr.orphanHistoryLogId = norm.id } catch {}
      }
      throw postInsertErr
    }
  },
  deleteManyByIds: async (ids = []) => {
    const idSet = new Set((Array.isArray(ids) ? ids : []).filter(Boolean))
    if (idSet.size === 0) return true

    // Resolve every log's full identity before deleting: a legacy copy may be
    // keyed by the table UUID in one store and by Log_ID in the other.
    const removedKeys = new Set()
    for (const id of idSet) {
      for (const key of await loadNeedleLogIdentityKeys(id)) removedKeys.add(key)
    }

    // Drop the deleted logs from the blob mirror BEFORE deleting table rows:
    // a failed cleanup after the table delete would let a later list() migrate
    // the still-present legacy copy back into the table.
    await removeLegacyRowsFromBlob('needle_history_logs', [...removedKeys], 'SYS_NEEDLE_HISTORY_LOGS')

    let tableDeleted = false
    for (const id of idSet) {
      try {
        const res = await db.from('needle_history_logs').delete().eq('id', id)
        assertCloudMutationResult(res, { allowSchemaFallback: true })
        tableDeleted = true
      } catch (e) {
        rethrowUnlessSchemaFallback(e, true)
      }
    }

    const currentLogs = await NeedleHistoryAPI.list()
    const updated = currentLogs.filter((l) => (
      !idSet.has(l.id) && !idSet.has(l.logId)
      && !needleLogKeys(l).some((k) => removedKeys.has(k))
    ))
    try { localStorage.setItem('textileops_tbl_needle_history_logs', JSON.stringify(updated)) } catch {}
    if (tableDeleted && await isLegacyMigrationDone('needle_history_logs')) {
      // Same mirror semantics as NeedleSetAPI.delete: the table is authoritative
      // once the legacy migration is done, so the blob keeps only what
      // removeLegacyRowsFromBlob left instead of being re-seeded with the merged
      // table list (a stale copy there is a resurrection vector if the marker is
      // ever cleared or read as absent).
      return true
    }
    await saveSystemConfig('needle_history_logs', updated, {
      legacyWorkOrderId: 'SYS_NEEDLE_HISTORY_LOGS',
      localCacheKey: 'textileops_tbl_needle_history_logs',
    })
    return true
  },
}


export const MACHINE_STATUS = [
  { value: 'RUNNING', label: 'เดินเครื่อง' },
  { value: 'BREAKDOWN', label: 'เครื่องเสีย' },
  { value: 'MAINTENANCE', label: 'ซ่อมบำรุง' },
  { value: 'IDLE', label: 'ว่าง' },
  { value: 'DECOMMISSIONED', label: 'เลิกใช้งาน' },
]

export const CYL_STATUS = [
  { value: 'STANDARD', label: 'มาตรฐาน' },
  { value: 'SWAPPED', label: 'สลับแล้ว' },
  { value: 'SPARE', label: 'สำรอง' },
  { value: 'REPAIR', label: 'ซ่อม' },
  { value: 'RESERVE', label: 'สำรอง' },
  { value: 'WAIT_SERVICE', label: 'รอซ่อม (เข็มสึก)' },
  { value: 'SCRAP', label: 'ตัดทิ้ง' },
]

export const WO_STATUS = [
  { value: 'IN_PROGRESS', label: 'กำลังทำ' },
  { value: 'COMPLETED',   label: 'เสร็จสิ้น' },
  { value: 'OPEN',        label: 'เปิดผลิต' },
  { value: 'WAIT_ADJUST', label: 'รอปรับ' },
  { value: 'WAIT_REPAIR', label: 'รอแก้ไข' },
  { value: 'WAIT_PARTS',  label: 'รออะไหล่' },
  { value: 'WAIT_YARN',   label: 'รอเส้นด้าย' },
  { value: 'ADJUSTING',   label: 'กำลังปรับ' },
  { value: 'REPAIRING',   label: 'กำลังแก้ไข' },
  { value: 'ADJUSTED',    label: 'งานปรับ' },
  { value: 'REPAIRED',    label: 'แจ้งซ่อม' },
  { value: 'MAINTENANCE', label: 'งาน Maintenance' },
  { value: 'WAIT_TEST',   label: 'รอผลเทส' },
]

export const WO_PRIORITY = [
  { value: 'CRITICAL', label: 'วิกฤต' },
  { value: 'HIGH', label: 'สูง' },
  { value: 'MEDIUM', label: 'กลาง' },
  { value: 'LOW', label: 'ต่ำ' },
]

export const WO_JOB_TYPE = [
  { value: 'REPAIR', label: '🛠️ แจ้งซ่อม (Repair)' },
  { value: 'DESIGN', label: '🎨 ปรับแบบ (Design)' },
  { value: 'PM',     label: '🧹 PM / ล้างเครื่อง' },
  { value: 'SETUP',  label: '⚙️ เตรียมเครื่อง (Setup)' },
]

export const TECH_SKILL_LEVELS = [
  { value: 'Master',    label: 'Master (ช่างผู้เชี่ยวชาญระดับสูง)', color: '#8b5cf6' },
  { value: 'Senior',    label: 'Senior (ช่างอาวุโส)',              color: '#3b82f6' },
  { value: 'Mid-Level', label: 'Mid-Level (ช่างระดับกลาง)',        color: '#10b981' },
  { value: 'Junior',    label: 'Junior (ช่างฝึกหัด / ผู้ช่วย)',     color: '#f59e0b' },
]

export const TECH_SPECIALIZATIONS = [
  'งานซ่อมเครื่องจักรหลัก (Machine Repair)',
  'ปรับแบบลายผ้า / ลาย Cy/Dail (Design Adjustment)',
  'PM ล้างเครื่อง / โอเวอร์ฮอล (PM & Overhaul)',
  'ระบบไฟฟ้าและอิเล็กทรอนิกส์ (Electronics & Control)',
  'งานซ่อมบำรุงทั่วไป (General Maintenance)',
]

export const PM_TYPE = [
  { label: '30 วัน', value: '30' },
  { label: '60 วัน', value: '60' },
  { label: '90 วัน', value: '90' },
  { label: 'ระบุเอง', value: 'CUSTOM' },
]

export const PM_STATUS = [
  { value: 'SCHEDULED', label: 'ตามแผน' },
  { value: 'IN_PROGRESS', label: 'กำลังดำเนินการ' },
  { value: 'COMPLETED', label: 'เสร็จแล้ว' },
  { value: 'OVERDUE', label: 'เกินกำหนด' },
  { value: 'CANCELLED', label: 'ยกเลิก' },
]

export const PART_STATUS = [
  { value: 'IN_STOCK', label: 'มีของ' },
  { value: 'LOW_STOCK', label: 'สต็อกต่ำ' },
  { value: 'OUT_OF_STOCK', label: 'หมดสต็อก' },
]

export const PO_STATUS = [
  { value: 'ORDERED',   label: 'รอของ' },
  { value: 'RECEIVED',  label: 'ได้รับของแล้ว' },
  { value: 'CANCELLED', label: 'ยกเลิก' },
]

export const TXN_TYPE = [
  { value: 'RECEIVE', label: 'รับเข้า' },
  { value: 'ISSUE', label: 'เบิกออก' },
  { value: 'ADJUST', label: 'ปรับยอด' },
  { value: 'RETURN', label: 'คืนเข้า' },
  { value: 'SCRAP', label: 'ตัดทิ้ง' },
]

export const REPAIR_STATUS = [
  { value: 'PENDING',     label: 'รอแก้ไข' },
  { value: 'IN_PROGRESS', label: 'กำลังแก้ไข' },
  { value: 'WAIT_PARTS',  label: 'รออะไหล่' },
  { value: 'COMPLETED',   label: 'แก้ไขสำเร็จ' },
]

/**
 * Generates formatted Job ID: JOB-YYYYMMDD-XXXX
 */
export function generateJobId(existingJobs = []) {
  const now = new Date()
  const yyyy = now.getFullYear()
  const mm = String(now.getMonth() + 1).padStart(2, '0')
  const dd = String(now.getDate()).padStart(2, '0')
  const datePrefix = `JOB-${yyyy}${mm}${dd}`

  let countToday = 1
  existingJobs.forEach((job) => {
    const id = String(job.Job_ID || job['Job ID'] || job.job_id || job.WO_ID || job.wo_id || job.id || '')
    if (id.startsWith(datePrefix)) {
      const parts = id.split('-')
      if (parts.length >= 3) {
        const num = parseInt(parts[2], 10)
        if (!isNaN(num) && num >= countToday) {
          countToday = num + 1
        }
      }
    }
  })

  const seq = String(countToday).padStart(4, '0')
  return `${datePrefix}-${seq}`
}

/**
 * Formats minutes into human-readable Thai duration string.
 */
export function formatMinutesToThai(totalMinutes = 0) {
  const mins = Math.max(0, Math.floor(totalMinutes || 0))
  const hours = Math.floor(mins / 60)
  const minutes = mins % 60
  const parts = []
  if (hours > 0) parts.push(`${hours} ชม.`)
  if (minutes > 0 || hours === 0) parts.push(`${minutes} นาที`)
  return parts.join(' ')
}

/**
 * Calculates only the in-shift overlap of interruption logs. Net working time
 * must not be reduced by interruptions that occurred outside the 08:00-20:00
 * shift or on Sunday; those periods are already excluded from working time.
 */
export function calculateShiftInterruptionMinutes(
  interruptionLogs = [],
  jobStart,
  jobEnd,
  shiftStartHour = 8,
  shiftEndHour = 20,
  excludeSunday = true
) {
  let logs = interruptionLogs
  if (typeof logs === 'string') {
    try { logs = JSON.parse(logs) } catch { logs = [] }
  }
  if (!Array.isArray(logs) || logs.length === 0) return 0
  const jobStartMs = new Date(jobStart).getTime()
  const jobEndMs = new Date(jobEnd).getTime()
  if (!Number.isFinite(jobStartMs) || !Number.isFinite(jobEndMs) || jobEndMs <= jobStartMs) return 0

  let totalMinutes = 0
  logs.forEach((log) => {
    if (!log) return
    const startMs = new Date(log.start_time || log.StartTime || log.created_at || '').getTime()
    if (!Number.isFinite(startMs)) return
    const explicitEnd = log.end_time || log.EndTime
    let endMs = explicitEnd ? new Date(explicitEnd).getTime() : NaN
    if (!Number.isFinite(endMs)) {
      const durationMinutes = Number(log.duration_minutes) || (Number(log.duration_hours) * 60) || 0
      if (durationMinutes > 0) endMs = startMs + durationMinutes * 60000
      else if (log.is_active === true) endMs = Date.now()
    }
    if (!Number.isFinite(endMs) || endMs <= startMs) return

    const clippedStart = new Date(Math.max(jobStartMs, startMs))
    const clippedEnd = new Date(Math.min(jobEndMs, endMs))
    if (clippedEnd <= clippedStart) return
    totalMinutes += calculateShiftWorkingMinutes(
      clippedStart,
      clippedEnd,
      shiftStartHour,
      shiftEndHour,
      excludeSunday
    )
  })
  return totalMinutes
}

/**
 * Calculates total lost/interrupted duration from an array of interruption logs.
 */
export function calculateInterruptionTotal(interruptionLogs = []) {
  let logs = interruptionLogs
  if (typeof logs === 'string') {
    try { logs = JSON.parse(logs) } catch { logs = [] }
  }
  if (!Array.isArray(logs) || logs.length === 0) {
    return { totalMinutes: 0, lostHoursDecimal: 0, lostDurationText: '0 นาที', activeLog: null }
  }

  let totalMinutes = 0
  let activeLog = null

  logs.forEach((log) => {
    if (!log) return
    const start = log.start_time || log.StartTime || log.created_at
    const explicitEnd = log.end_time || log.EndTime
    const isActiveOpen = log.is_active === true && !explicitEnd
    const end = explicitEnd || (isActiveOpen ? new Date().toISOString() : null)
    const hasExplicitDuration = Number(log.duration_minutes) > 0 || Number(log.duration_hours) > 0
    if (isActiveOpen && start) {
      activeLog = log
    }
    if (start && end) {
      const diffMs = new Date(end).getTime() - new Date(start).getTime()
      if (diffMs > 0) {
        totalMinutes += Math.floor(diffMs / (1000 * 60))
      }
    } else if (log.is_active === false && !end && hasExplicitDuration) {
      totalMinutes += Number(log.duration_minutes) || (Number(log.duration_hours) * 60) || 0
    } else if (!end && hasExplicitDuration && !log.start_time && !log.StartTime && log.is_active !== true) {
      totalMinutes += Number(log.duration_minutes) || (Number(log.duration_hours) * 60) || 0
    } else if (start && !end) {
      activeLog = log
      const diffMs = Date.now() - new Date(start).getTime()
      if (diffMs > 0) {
        totalMinutes += Math.floor(diffMs / (1000 * 60))
      }
    } else if (hasExplicitDuration) {
      totalMinutes += Number(log.duration_minutes) || (Number(log.duration_hours) * 60) || 0
    }
  })

  const lostHoursDecimal = Math.round((totalMinutes / 60) * 100) / 100
  return {
    totalMinutes,
    lostHoursDecimal,
    lostDurationText: formatMinutesToThai(totalMinutes),
    activeLog,
  }
}

/**
 * Calculates the total minutes falling on Sundays (Day 0) between two timestamps.
 * Factory shift operates Monday-Saturday (12h/day). Sundays are non-working days.
 */
export function calculateSundayMinutes(startTimestamp, endTimestamp) {
  if (!startTimestamp || !endTimestamp) return 0
  const start = new Date(startTimestamp)
  const end = new Date(endTimestamp)
  if (isNaN(start.getTime()) || isNaN(end.getTime()) || end <= start) return 0

  let sundayMinutes = 0
  const currentDayStart = new Date(start.getFullYear(), start.getMonth(), start.getDate())
  let dayCursor = new Date(currentDayStart)

  while (dayCursor <= end) {
    if (dayCursor.getDay() === 0) { // 0 = Sunday
      const sundayStart = new Date(dayCursor.getFullYear(), dayCursor.getMonth(), dayCursor.getDate(), 0, 0, 0, 0)
      const sundayEnd = new Date(dayCursor.getFullYear(), dayCursor.getMonth(), dayCursor.getDate(), 23, 59, 59, 999)

      const overlapStart = Math.max(start.getTime(), sundayStart.getTime())
      const overlapEnd = Math.min(end.getTime(), sundayEnd.getTime() + 1)

      if (overlapEnd > overlapStart) {
        sundayMinutes += Math.floor((overlapEnd - overlapStart) / (1000 * 60))
      }
    }
    dayCursor.setDate(dayCursor.getDate() + 1)
  }

  return sundayMinutes
}

/**
 * Counts working days between two dates, automatically excluding Sundays.
 */
export function countWorkingDaysExcludingSundays(startDate, targetDate) {
  if (!startDate || !targetDate) return 0
  const start = new Date(startDate)
  const end = new Date(targetDate)
  start.setHours(0, 0, 0, 0)
  end.setHours(0, 0, 0, 0)

  if (start.getTime() === end.getTime()) return 0

  const isFuture = end > start
  let current = isFuture ? new Date(start) : new Date(end)
  const stop = isFuture ? new Date(end) : new Date(start)

  let workingDays = 0
  while (current < stop) {
    current.setDate(current.getDate() + 1)
    if (current.getDay() !== 0) { // 0 = Sunday
      workingDays++
    }
  }

  return isFuture ? workingDays : -workingDays
}

/**
 * Calculates working minutes between two timestamps based on a 12-hour daily shift (08:00 - 20:00).
 * Excludes Sundays (Day 0) and off-shift night hours (20:00 - 08:00).
 */
export function calculateShiftWorkingMinutes(
  startTimestamp,
  endTimestamp,
  shiftStartHour = 8,
  shiftEndHour = 20,
  excludeSunday = true
) {
  if (!startTimestamp || !endTimestamp) return 0
  const start = new Date(startTimestamp)
  const end = new Date(endTimestamp)
  if (isNaN(start.getTime()) || isNaN(end.getTime()) || end <= start) return 0

  let totalWorkingMinutes = 0
  const cur = new Date(start.getFullYear(), start.getMonth(), start.getDate())
  const lastDay = new Date(end.getFullYear(), end.getMonth(), end.getDate())

  while (cur <= lastDay) {
    if (!excludeSunday || cur.getDay() !== 0) { // 0 = Sunday
      const dayShiftStart = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate(), shiftStartHour, 0, 0, 0)
      const dayShiftEnd = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate(), shiftEndHour, 0, 0, 0)

      const overlapStart = Math.max(start.getTime(), dayShiftStart.getTime())
      const overlapEnd = Math.min(end.getTime(), dayShiftEnd.getTime())

      if (overlapEnd > overlapStart) {
        totalWorkingMinutes += Math.floor((overlapEnd - overlapStart) / (1000 * 60))
      }
    }
    cur.setDate(cur.getDate() + 1)
  }

  return totalWorkingMinutes
}

/**
 * Calculates duration in decimal hours and human-readable Thai text,
 * automatically calculating working minutes based on a 12-hour daily shift (08:00 - 20:00, Mon-Sat),
 * deducting Sundays (non-working factory day), off-shift night hours (20:00 - 08:00),
 * and lost/interrupted time.
 */
export function calculateDuration(
  startTimestamp,
  endTimestamp,
  interruptionLogs = [],
  excludeSunday = true,
  shiftStartHour = 8,
  shiftEndHour = 20
) {
  if (!startTimestamp || !endTimestamp) {
    return {
      hoursDecimal: 0,
      durationText: '0 วัน',
      daysCount: 0,
      daysText: '0 วัน',
      grossTotalMinutes: 0,
      grossHoursDecimal: 0,
      grossDurationText: '-',
      sundayMinutes: 0,
      sundayHoursDecimal: 0,
      sundayDurationText: '0 นาที',
      offShiftMinutes: 0,
      offShiftHoursDecimal: 0,
      offShiftDurationText: '0 นาที',
      lostHoursDecimal: 0,
      lostDurationText: '0 นาที',
      netHoursDecimal: 0,
      netDurationText: '-',
      activeInterruption: null,
    }
  }
  const start = new Date(startTimestamp)
  const end = new Date(endTimestamp)
  const diffMs = end.getTime() - start.getTime()
  if (isNaN(diffMs) || diffMs < 0) {
    return {
      hoursDecimal: 0,
      durationText: '0 วัน',
      daysCount: 0,
      daysText: '0 วัน',
      grossTotalMinutes: 0,
      grossHoursDecimal: 0,
      grossDurationText: '0 นาที',
      sundayMinutes: 0,
      sundayHoursDecimal: 0,
      sundayDurationText: '0 นาที',
      offShiftMinutes: 0,
      offShiftHoursDecimal: 0,
      offShiftDurationText: '0 นาที',
      lostHoursDecimal: 0,
      lostDurationText: '0 นาที',
      netHoursDecimal: 0,
      netDurationText: '0 นาที',
      activeInterruption: null,
    }
  }

  const grossTotalMinutes = Math.floor(diffMs / (1000 * 60))
  const grossHoursDecimal = Math.round((grossTotalMinutes / 60) * 100) / 100
  const grossDurationText = formatMinutesToThai(grossTotalMinutes)
  const daysCount = Math.max(0, Math.floor(grossTotalMinutes / (24 * 60)))
  const daysText = `${daysCount} วัน`

  // 1. Sunday (Non-working factory day-off) deduction
  const sundayMinutes = excludeSunday ? calculateSundayMinutes(start, end) : 0
  const sundayHoursDecimal = Math.round((sundayMinutes / 60) * 100) / 100
  const sundayDurationText = formatMinutesToThai(sundayMinutes)

  // 2. Shift working minutes (12h/day: 08:00 - 20:00, Mon-Sat)
  const workingShiftMinutes = calculateShiftWorkingMinutes(start, end, shiftStartHour, shiftEndHour, excludeSunday)

  // 3. Off-shift night deduction (20:00 - 08:00)
  const offShiftMinutes = Math.max(0, grossTotalMinutes - sundayMinutes - workingShiftMinutes)
  const offShiftHoursDecimal = Math.round((offShiftMinutes / 60) * 100) / 100
  const offShiftDurationText = formatMinutesToThai(offShiftMinutes)

  // 4. Interruption / Lost Time deduction
  const { totalMinutes: lostMinutes, lostHoursDecimal, lostDurationText, activeLog } = calculateInterruptionTotal(interruptionLogs)
  const lostShiftMinutes = calculateShiftInterruptionMinutes(
    interruptionLogs,
    start,
    end,
    shiftStartHour,
    shiftEndHour,
    excludeSunday
  )

  // 5. Net working time = in-shift work minus only in-shift interruptions
  const netMinutes = Math.max(0, workingShiftMinutes - lostShiftMinutes)
  const netHoursDecimal = Math.round((netMinutes / 60) * 100) / 100
  const netDurationText = formatMinutesToThai(netMinutes)

  return {
    hoursDecimal: netHoursDecimal,
    durationText: daysText,
    daysCount,
    daysText,
    grossTotalMinutes,
    grossHoursDecimal,
    grossDurationText,
    sundayMinutes,
    sundayHoursDecimal,
    sundayDurationText,
    offShiftMinutes,
    offShiftHoursDecimal,
    offShiftDurationText,
    lostHoursDecimal,
    lostDurationText,
    netHoursDecimal,
    netDurationText,
    activeInterruption: activeLog,
  }
}

/**
 * Evaluates SLA Performance based on Job Type and KPI Target Days (12-hour shift base, excluding Sundays).
 */
export function calculateSlaPerformance(job, targetDaysMap = { REPAIR: 1.0, DESIGN: 3.0, PM: 2.0, SETUP: 1.0 }, hoursPerDay = 12, excludeSunday = true) {
  const type = (String(job.JobType ?? job['Job Type'] ?? '').trim() || 'REPAIR').toUpperCase()
  const targetDays = targetDaysMap[type] || 1.0
  const targetHours = targetDays * hoursPerDay

  const isCompleted = isCompletedStatusValue(job.Status)
  const isCancelled = isCancelledStatusValue(job.Status)
  if (isCancelled) {
    return {
      ...buildEmptySla(targetDays, targetHours),
      hoursDecimal: 0,
      netHoursDecimal: 0,
      grossHoursDecimal: 0,
      daysCount: 0,
      daysText: '0 วัน',
      durationText: 'ยกเลิก',
      isCancelled: true,
      label: 'ยกเลิก',
    }
  }
  const isWaitingTech = isJobWaitingTech(job)

  const startTimestamp = resolveSlaStart(job)
  if (!startTimestamp) {
    const directHours = parseFloat(job.WorkingHoursDecimal || job['Working Hours'] || job.Duration) || 0
    if (directHours > 0) {
      if (isWaitingTech) {
        return buildWaitingTechSla(targetDays, targetHours, directHours)
      }
      return buildDirectHoursSla(job, targetDays, targetHours, directHours)
    }
    return buildEmptySla(targetDays, targetHours)
  }

  const endTimestamp = job.EndTimestamp || job['End Timestamp'] || (job.EndDate && job.EndTime ? `${job.EndDate}T${job.EndTime}` : null) || (isCompleted ? (job.completed_at || job.updated_at) : new Date().toISOString())
  const interruptions = parseInterruptionLogs(job)
  const durationResult = calculateDuration(startTimestamp, endTimestamp, interruptions, excludeSunday)

  if (isWaitingTech) {
    const directHours = parseFloat(job.WorkingHoursDecimal || job['Working Hours'] || job.Duration) || 0
    return buildWaitingTechSla(targetDays, targetHours, directHours, durationResult)
  }

  const netHours = resolveSlaNetHours(job, isCompleted, durationResult)

  const isOnTime = netHours <= targetHours

  return buildDurationSla({ targetDays, targetHours, durationResult, netHours, isOnTime, isCompleted })
}

// ============================================================
// Circular Knitting Center Check Constants & Helpers
// ============================================================

export const DEFAULT_SINGLE_CHECKLIST_ITEMS = [
  { no: 1, item: 'กลม cylinder', std: '0.03' },
  { no: 2, item: 'สูงต่ำ cylinder', std: '0.03' },
  { no: 3, item: 'สูงต่ำ cambox cylinder', std: '0.03' },
  { no: 4, item: 'กลม cambox cylinder', std: '0.03' },
  { no: 5, item: 'กลม singer', std: '0.03' },
  { no: 6, item: 'สูงต่ำ singer', std: '0.03' },
  { no: 7, item: 'ระยะห่าง singer', std: '0.15><0.20' },
  { no: 8, item: 'กลม วงแปรง', std: '0.20' },
  { no: 9, item: 'สูง-ต่ำ วงแปรง', std: '0.20' },
  { no: 10, item: 'กลม take down', std: '1.00' },
]

export const DEFAULT_DOUBLE_CHECKLIST_ITEMS = [
  { no: 1, item: 'กลม Cylinder', std: '0.03' },
  { no: 2, item: 'สูง-ต่ำ Cylinder', std: '0.03' },
  { no: 3, item: 'กลม Cambox Cylinder', std: '0.03' },
  { no: 4, item: 'สูง-ต่ำ Cambox Cylinder', std: '0.03' },
  { no: 5, item: 'กลม Dail', std: '0.03' },
  { no: 6, item: 'สูง-ต่ำ Dail', std: '0.03' },
  { no: 7, item: 'ระยะห่าง cambox Dail', std: '0.15><0.20' },
  { no: 8, item: 'กลมสามขา', std: '0.03' },
  { no: 9, item: 'สูงต่ำสามขา', std: '0.03' },
  { no: 10, item: 'สูง-ต่ำ วงแปรง', std: '0.20' },
  { no: 11, item: 'ระยะห่าง แปรง', std: '0.20' },
  { no: 12, item: 'กลม Takedown', std: '1.00' },
]

/**
 * Generates Doc No for Center Checks: CS-S-YYYYMMDD-001 (Single) / CS-D-YYYYMMDD-001 (Double)
 */
export function generateCenterCheckDocNo(type = 'Single', existingRecords = []) {
  const now = new Date()
  const yyyy = now.getFullYear()
  const mm = String(now.getMonth() + 1).padStart(2, '0')
  const dd = String(now.getDate()).padStart(2, '0')
  const dateStr = `${yyyy}${mm}${dd}`
  const prefix = type === 'Double' ? `CS-D-${dateStr}-` : `CS-S-${dateStr}-`

  const todayNums = (existingRecords || [])
    .filter((r) => r.doc_no && r.doc_no.startsWith(prefix))
    .map((r) => {
      const parts = r.doc_no.split('-')
      return parseInt(parts[parts.length - 1], 10) || 0
    })

  const maxNum = todayNums.length > 0 ? Math.max(...todayNums) : 0
  const nextSeq = String(maxNum + 1).padStart(3, '0')
  return `${prefix}${nextSeq}`
}

export const CenterCheckStandardsAPI = {
  getStandards: async () => {
    const standards = await getSystemConfig('center_check_standards', {
      legacyWorkOrderId: 'SYS_CENTER_CHECK_STANDARDS',
      localCacheKey: 'txops_center_check_standards',
      defaultValue: {
        Single: DEFAULT_SINGLE_CHECKLIST_ITEMS,
        Double: DEFAULT_DOUBLE_CHECKLIST_ITEMS,
      },
    })

    return {
      Single: Array.isArray(standards?.Single) ? standards.Single : DEFAULT_SINGLE_CHECKLIST_ITEMS,
      Double: Array.isArray(standards?.Double) ? standards.Double : DEFAULT_DOUBLE_CHECKLIST_ITEMS,
    }
  },

  saveStandards: async (standards) => {
    const payload = {
      Single: Array.isArray(standards?.Single) ? standards.Single : DEFAULT_SINGLE_CHECKLIST_ITEMS,
      Double: Array.isArray(standards?.Double) ? standards.Double : DEFAULT_DOUBLE_CHECKLIST_ITEMS,
    }

    await saveSystemConfig('center_check_standards', payload, {
      legacyWorkOrderId: 'SYS_CENTER_CHECK_STANDARDS',
      localCacheKey: 'txops_center_check_standards',
    })

    return payload
  },

  resetStandards: async () => {
    await deleteSystemConfig('center_check_standards', {
      legacyWorkOrderId: 'SYS_CENTER_CHECK_STANDARDS',
      localCacheKey: 'txops_center_check_standards',
    })

    return {
      Single: DEFAULT_SINGLE_CHECKLIST_ITEMS,
      Double: DEFAULT_DOUBLE_CHECKLIST_ITEMS,
    }
  },
}

/* ── Spare Needle Requests API (เบิกเข็ม Spare ประจำเครื่องจักร) ── */
export const SPARE_NEEDLE_AUTO_COMPLETE_MS = 24 * 60 * 60 * 1000 // 24 ชั่วโมง

export function isPreparedSpareRequestExpired24h(item = {}, nowMs = Date.now()) {
  if (!item || item.status !== 'PREPARED') return false
  const refDateStr = item.prepared_at || item.updated_at || item.created_at || ''
  if (!refDateStr) return false
  const refMs = new Date(refDateStr).getTime()
  return Number.isFinite(refMs) && nowMs - refMs >= SPARE_NEEDLE_AUTO_COMPLETE_MS
}

export function normalizeSpareNeedleRequest(item = {}, nowMs = Date.now()) {
  const id = item.id || item.request_no || `SNR-${Date.now()}`
  const autoCompleted = isPreparedSpareRequestExpired24h(item, nowMs)
  const refDateStr = item.prepared_at || item.updated_at || item.created_at || ''
  const refMs = refDateStr ? new Date(refDateStr).getTime() : NaN
  const autoAckAt =
    autoCompleted && Number.isFinite(refMs)
      ? new Date(refMs + SPARE_NEEDLE_AUTO_COMPLETE_MS).toISOString()
      : new Date(nowMs).toISOString()

  return {
    ...item,
    id,
    request_no: item.request_no || id,
    machine_mc: item.machine_mc || item.Machine_MC || item.Machine || item.machineId || '',
    cylinder_serial: item.cylinder_serial || item.Serial_NOW || item.serial || '',
    gauge: item.gauge || item.Gauge || '',
    technician_name: item.technician_name || item.technician || 'ช่างประจำกะ',
    shift: item.shift || 'กะเช้า',
    tracks_requested: (() => {
      let t = item.tracks_requested
      if (typeof t === 'string') {
        try { t = JSON.parse(t) } catch { t = null }
      }
      return t && typeof t === 'object'
        ? t
        : { dial: { t1: 0, t2: 0, singker: 0 }, cylinder: { t1: 0, t2: 0, t3: 0, t4: 0 } }
    })(),
    request_comment: item.request_comment || '',
    status: autoCompleted ? 'COMPLETED' : (item.status || 'PENDING'), // PENDING | PREPARED | COMPLETED | CANCELLED
    issued_items: (() => {
      let v = item.issued_items
      if (typeof v === 'string') {
        try { v = JSON.parse(v) } catch { v = [] }
      }
      return Array.isArray(v) ? v : []
    })(),
    issuer_name: item.issuer_name || '',
    issuer_comment: item.issuer_comment || '',
    prepared_at: item.prepared_at || null,
    acknowledged_at: item.acknowledged_at || (autoCompleted ? autoAckAt : null),
    created_at: item.created_at || new Date().toISOString(),
    updated_at: item.updated_at || new Date().toISOString(),
  }
}

const SPARE_REQUEST_LEGACY_OPTS = {
  legacyWorkOrderId: 'SYS_SPARE_NEEDLE_REQUESTS',
  localCacheKey: 'txops_tbl_spare_needle_requests',
}

async function syncSpareRequestLegacyBlob(mutator) {
  try {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const snapshot = await readLegacyBlobSnapshot({
        key: 'spare_needle_requests',
        ...SPARE_REQUEST_LEGACY_OPTS,
      })
      if (!Array.isArray(snapshot.rows)) return
      const next = mutator(snapshot.rows)
      if (!next || next === snapshot.rows) return
      try {
        await writeLegacyBlobRows({
          key: 'spare_needle_requests',
          ...SPARE_REQUEST_LEGACY_OPTS,
          rows: next,
          expectedUpdatedAt: snapshot.updatedAt,
        })
        return
      } catch (err) {
        if (!isLegacyBlobConflictError(err) || attempt === 2) throw err
      }
    }
  } catch (err) {
    console.warn('[SpareNeedleRequestAPI] Legacy blob sync warning:', err?.message || err)
  }
}

export const SpareNeedleRequestAPI = {
  tableName: 'spare_needle_requests',
  realtimeTables: ['spare_needle_requests', 'appconfigs'],
  list: async () => {
    try {
      const { data, error } = await db
        .from('spare_needle_requests')
        .select('*')
        .order('created_at', { ascending: false })
      if (error && shouldPropagateListError(error)) throw error
      if (!error && Array.isArray(data)) {
        const normalized = data.map((row) => normalizeSpareNeedleRequest(row))
        // Persist the 24h auto-complete. d1Client resolves `{ error }`, so the
        // result must be inspected; CAS on the row version when available so a
        // concurrent real acknowledgement is not reverted.
        const expired = data
          .map((rawRow, idx) => ({ rawRow, norm: normalized[idx] }))
          .filter(({ rawRow, norm }) => rawRow?.status === 'PREPARED' && norm?.status === 'COMPLETED')
        if (expired.length > 0) {
          try {
            const results = await Promise.all(expired.map(({ rawRow, norm }) => {
              let q = db
                .from('spare_needle_requests')
                .update({
                  status: 'COMPLETED',
                  acknowledged_at: norm.acknowledged_at,
                  updated_at: new Date().toISOString(),
                })
                .eq('id', norm.id)
              if (rawRow?.updated_at) q = q.eq('updated_at', rawRow.updated_at)
              if (typeof q?.select === 'function') q = q.select()
              return q
            }))
            const failed = results.filter((res) => res?.error)
            if (failed.length > 0) {
              console.warn('[SpareNeedleRequestAPI] 24h auto-complete warning:', failed[0].error)
            }
            const syncedById = new Map()
            expired.forEach(({ norm }, idx) => {
              const result = results[idx]
              const touchedRow = Array.isArray(result?.data) ? result.data[0] : result?.data
              const rowTouched = Array.isArray(result?.data) ? result.data.length > 0 : Boolean(result?.data)
              if (!result?.error && rowTouched) {
                syncedById.set(String(norm.id), {
                  status: 'COMPLETED',
                  acknowledged_at: norm.acknowledged_at,
                  updated_at: touchedRow?.updated_at || new Date().toISOString(),
                })
              }
            })
            if (syncedById.size > 0) {
              await syncSpareRequestLegacyBlob((current) => {
                let changed = false
                const next = current.map((r) => {
                  const patch = syncedById.get(String(r?.id))
                  if (!patch) return r
                  changed = true
                  return { ...r, ...patch }
                })
                return changed ? next : current
              })
            }
          } catch (autoErr) {
            console.warn('[SpareNeedleRequestAPI] 24h auto-complete warning:', autoErr)
          }
        }
        try { localStorage.setItem('txops_tbl_spare_needle_requests', JSON.stringify(normalized)) } catch {}
        return normalized
      }
    } catch (e) {
      if (shouldPropagateListError(e)) throw e
      console.warn('spare_needle_requests table load error, falling back to sys config:', e)
    }

    const fallbackList = await getSystemConfig('spare_needle_requests', {
      legacyWorkOrderId: 'SYS_SPARE_NEEDLE_REQUESTS',
      localCacheKey: 'txops_tbl_spare_needle_requests',
      defaultValue: [],
    })
    const rawFallback = Array.isArray(fallbackList) ? fallbackList : []
    const normalizedFallback = rawFallback.map((row) => normalizeSpareNeedleRequest(row))
    const hadExpired = rawFallback.some(
      (rawRow, idx) => rawRow?.status === 'PREPARED' && normalizedFallback[idx]?.status === 'COMPLETED'
    )
    if (hadExpired) {
      await SpareNeedleRequestAPI.saveAll(normalizedFallback).catch((autoErr) => {
        console.warn('[SpareNeedleRequestAPI] 24h auto-complete mirror warning:', autoErr)
      })
    }
    return normalizedFallback
  },
  saveAll: async (recordsList) => {
    if (!recordsList || recordsList.length === 0) {
      await deleteSystemConfig('spare_needle_requests', {
        legacyWorkOrderId: 'SYS_SPARE_NEEDLE_REQUESTS',
        localCacheKey: 'txops_tbl_spare_needle_requests',
      })
      return
    }
    await saveSystemConfig('spare_needle_requests', recordsList, {
      legacyWorkOrderId: 'SYS_SPARE_NEEDLE_REQUESTS',
      localCacheKey: 'txops_tbl_spare_needle_requests',
    })
  },
  create: async (item) => {
    const norm = normalizeSpareNeedleRequest(item)
    const { data, error } = await db
      .from('spare_needle_requests')
      .insert([norm])
      .select()
      .maybeSingle()
    if (!error && data) {
      const saved = normalizeSpareNeedleRequest(data)
      await syncSpareRequestLegacyBlob((current) => {
        if (current.some((r) => String(r?.id) === String(saved.id))) return current
        return [...current, saved]
      })
      return saved
    }
    if (error && !shouldFallbackSpareTableError(error)) {
      throw new Error(error.message || 'บันทึกคำขอเบิกเข็มไม่สำเร็จ')
    }

    const list = await SpareNeedleRequestAPI.list()
    const updated = [norm, ...list]
    await SpareNeedleRequestAPI.saveAll(updated)
    return norm
  },
  update: async (id, item) => {
    const {
      expectedStatus,
      __expectedStatus,
      expectedUpdatedAt,
      __expectedUpdatedAt,
      __versionReadFailed,
      ...rest
    } = item || {}
    if (__versionReadFailed) {
      throw new Error('โหลดเวอร์ชันใบเบิกไม่สำเร็จ กรุณาลองใหม่อีกครั้ง')
    }
    const targetExpectedStatus = expectedStatus ?? __expectedStatus
    const targetExpectedUpdatedAt = expectedUpdatedAt ?? __expectedUpdatedAt ?? null
    const updatedFields = {
      ...rest,
      updated_at: new Date().toISOString(),
    }
    let query = db
      .from('spare_needle_requests')
      .update(updatedFields)
      .eq('id', id)
    if (targetExpectedStatus) {
      query = query.eq('status', targetExpectedStatus)
    }
    // Compare-and-set claim: the update only lands while the row still carries
    // the version the caller read; without it a second tab would refund stock too.
    if (targetExpectedUpdatedAt) {
      query = query.eq('updated_at', targetExpectedUpdatedAt)
    }
    const { data, error } = await query
      .select()
      .maybeSingle()
    if (!error && data) {
      const saved = normalizeSpareNeedleRequest(data)
      await syncSpareRequestLegacyBlob((current) => {
        let changed = false
        const next = current.map((r) => {
          if (String(r?.id) !== String(id)) return r
          changed = true
          return { ...r, ...saved }
        })
        return changed ? next : current
      })
      return saved
    }
    if (error && !shouldFallbackSpareTableError(error)) {
      throw new Error(error.message || 'อัปเดตคำขอเบิกเข็มไม่สำเร็จ')
    }
    if (!error && !data) {
      if (targetExpectedUpdatedAt) throw buildSpareRequestClaimConflictError()
      throw new Error(
        targetExpectedStatus
          ? 'คำขอเบิกเข็มนี้ถูกดำเนินการไปแล้ว หรือสถานะเปลี่ยนไปแล้ว'
          : 'ไม่พบคำขอเบิกเข็มในระบบ (อาจถูกลบไปแล้ว)'
      )
    }

    const list = await SpareNeedleRequestAPI.list()
    let mergedRecord = null
    const updated = list.map((r) => {
      if (r.id === id) {
        if (targetExpectedStatus && String(r.status || '').toUpperCase() !== String(targetExpectedStatus).toUpperCase()) {
          throw new Error('คำขอเบิกเข็มนี้ถูกดำเนินการไปแล้ว หรือสถานะเปลี่ยนไปแล้ว')
        }
        if (targetExpectedUpdatedAt && String(r.updated_at ?? '') !== String(targetExpectedUpdatedAt)) {
          throw buildSpareRequestClaimConflictError()
        }
        mergedRecord = normalizeSpareNeedleRequest({ ...r, ...updatedFields })
        return mergedRecord
      }
      return r
    })
    if (!mergedRecord) {
      throw new Error('ไม่พบคำขอเบิกเข็มในระบบ (อาจถูกลบไปแล้ว)')
    }
    await SpareNeedleRequestAPI.saveAll(updated)
    return mergedRecord
  },
  getById: async (id, options = {}) => {
    try {
      const { data, error } = await db
        .from('spare_needle_requests')
        .select('*')
        .eq('id', id)
        .maybeSingle()
      if (error) {
        const msg = String(error.message || '')
        if (error.status === 401 || error.status === 403 || /unauthor|401|403/i.test(msg)) {
          throw error
        }
      }
      if (!error && data) {
        const stored = data.updated_at ?? null
        const record = normalizeSpareNeedleRequest(data)
        return options.withMeta ? { record, storedUpdatedAt: stored } : record
      }
      // A clean answer with no row is authoritative: never let a stale
      // sys-config blob resurrect a request the table reports as deleted.
      if (!error) return null
    } catch (e) {
      const msg = String(e?.message || '')
      if (e?.status === 401 || e?.status === 403 || /unauthor|401|403/i.test(msg)) {
        throw e
      }
    }

    // Sys-config fallback: read the raw array so `storedUpdatedAt` is the value
    // actually stored (null for legacy rows), never the timestamp normalize()
    // fabricates on every read.
    const fallbackList = await getSystemConfig('spare_needle_requests', {
      legacyWorkOrderId: 'SYS_SPARE_NEEDLE_REQUESTS',
      localCacheKey: 'txops_tbl_spare_needle_requests',
      defaultValue: [],
    })
    const rows = Array.isArray(fallbackList) ? fallbackList : []
    const rawRow = rows.find((r) => {
      if (!r) return false
      const rowId = r.id || r.request_no
      return String(rowId ?? '') === String(id)
    })
    if (!rawRow) return null
    const record = normalizeSpareNeedleRequest(rawRow)
    if (options.withMeta) return { record, storedUpdatedAt: rawRow.updated_at ?? null }
    return record
  },
  delete: async (id) => {
    const { error } = await db
      .from('spare_needle_requests')
      .delete()
      .eq('id', id)
    if (!error) {
      try {
        const raw = localStorage.getItem('txops_tbl_spare_needle_requests')
        if (raw) {
          const parsed = JSON.parse(raw)
          const filtered = parsed.filter((r) => r.id !== id)
          localStorage.setItem('txops_tbl_spare_needle_requests', JSON.stringify(filtered))
        }
      } catch {}
      await syncSpareRequestLegacyBlob((current) => {
        const next = current.filter((r) => String(r?.id) !== String(id))
        return next.length === current.length ? current : next
      })
      return true
    }
    if (!shouldFallbackSpareTableError(error)) {
      throw new Error(error.message || 'ลบคำขอเบิกเข็มไม่สำเร็จ')
    }

    const list = await SpareNeedleRequestAPI.list()
    const updated = list.filter((r) => r.id !== id)
    await SpareNeedleRequestAPI.saveAll(updated)
    return true
  },
}
