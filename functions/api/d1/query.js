// functions/api/d1/query.js
// Cloudflare Pages Function: Universal Query API for D1 with Realtime Change Logging
// SECURITY: requires Bearer token (see functions/api/_auth.js), no raw SQL,
// identifier sanitization, mandatory filters for update/delete.

import { corsHeaders, jsonResponse, verifyAuthToken, getBearerToken, resolveLiveAuthUser } from '../_auth.js'
import { enforcePublicRepairRateLimit, enforcePublicSpareRateLimit } from './rateLimit.js'
import { dispatchServerRepairNotification } from '../line-dispatch.js'
import { autoCloseInterruptionsForCompletedRepair } from '../_interruptionAutoClose.js'

const IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/
const BLOCKED_TABLES = new Set(['_d1_change_log', 'rate_limits'])

export async function onRequestOptions(context) {
  return new Response(null, { status: 204, headers: corsHeaders(context?.request) })
}

function assertIdent(name, label = 'identifier') {
  if (!IDENT_RE.test(String(name))) {
    throw new Error(`Invalid ${label}: ${name}`)
  }
  return String(name)
}

function quoteIdent(name, label) {
  return `"${assertIdent(name, label)}"`
}

// --- Public scan reads (no token): narrow allowlist for /repair/:serial ───
// Factory operators scan QR without an account. Only exact-serial (or long-core
// suffix LIKE) reads on cylinders/machines are allowed; everything else 401s.
// Rows are capped (PUBLIC_READ_LIMIT) so the endpoint cannot dump tables.
const PUBLIC_SERIAL_TABLES = new Set(['cylinders', 'machines'])
const PUBLIC_SERIAL_COLUMNS = new Set(['Serial_NOW', 'Serial_OLD', 'Serial_NEW', 'Mc', 'NewMC'])
const PUBLIC_READ_LIMIT = 5

export function isPublicSerialRead({ table, action, filters }) {
  if (String(action || 'select').toLowerCase() !== 'select') return false
  if (!PUBLIC_SERIAL_TABLES.has(String(table))) return false
  if (!Array.isArray(filters) || filters.length === 0) return false
  for (const f of filters) {
    if (!PUBLIC_SERIAL_COLUMNS.has(String(f?.column))) return false
    const op = String(f?.op || 'eq').toLowerCase()
    if (op === 'eq') {
      if (typeof f.value !== 'string' || !f.value.trim()) return false
    } else if (op === 'like' || op === 'ilike') {
      // Suffix match, e.g. Serial_NEW LIKE '%AT23052601%' for 'AT23052601(DBW)'.
      // Require a long literal core so '%' / '%ab%' / '____%' cannot scrape the table.
      const core = String(f.value || '').replace(/[%_]/g, '').trim()
      if (core.length < 4) return false
    } else {
      return false
    }
  }
  return true
}

// --- Public appconfigs reads (anon EASY & repair flow) ---
// 1. key=technicians: public tech dropdown, stripped of PII fields (Line_ID, Telegram_ID, Phone)
// 2. key=repair_issue_options: public quick symptom chips for EASY/COMPLEX repair scanning
const PUBLIC_APPCONFIG_KEYS = new Set(['technicians', 'repair_issue_options'])
const PUBLIC_TECH_KEY = 'technicians'
const PUBLIC_TECH_FIELDS = new Set(['id', 'Technician_ID', 'Name', 'name', 'SkillLevel', 'Specialization', 'Status'])

export function isPublicAppConfigRead({ table, action, select, filters }) {
  if (String(action || 'select').toLowerCase() !== 'select') return false
  if (String(table) !== 'appconfigs') return false
  if (String(select || '').trim() !== 'value') return false
  if (!Array.isArray(filters) || filters.length !== 1) return false
  const [f] = filters
  if (String(f?.column) !== 'key') return false
  if (!['eq', 'is'].includes(String(f?.op || 'eq').toLowerCase())) return false
  return PUBLIC_APPCONFIG_KEYS.has(String(f?.value || ''))
}

export function projectPublicTechnicians(value) {
  let parsed = value
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed)
    } catch {
      return '[]'
    }
  }
  if (!Array.isArray(parsed)) return '[]'
  return JSON.stringify(
    parsed.map((t) => {
      if (!t || typeof t !== 'object') return t
      const out = {}
      for (const k of PUBLIC_TECH_FIELDS) {
        if (t[k] !== undefined) out[k] = t[k]
      }
      return out
    })
  )
}
// --- Public repair submission (anon QR flow): repair_requests insert only ---
// The QR scan page lets workers report a repair without logging in. This is a
// narrow write exception: one row, repair_requests only, no batch, no update/
// delete/upsert. The server enforces the fields, status rules, and request_no.
const PUBLIC_REPAIR_TABLE = 'repair_requests'
const PUBLIC_REPAIR_FIELDS = new Set([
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
  'machine_mc',
  'problem_cause',
])
const PUBLIC_REPAIR_MAX_TEXT = 4000
const PUBLIC_REPAIR_MAX_NAME = 200
const PUBLIC_REPAIR_STATUSES = new Set(['PENDING', 'APPROVED'])

const cleanText = (value) => (value == null ? '' : String(value).trim())

export function isPublicRepairInsertRequest({ table, action }) {
  if (String(table) !== PUBLIC_REPAIR_TABLE) return false
  return String(action || 'select').toLowerCase() === 'insert'
}

function publicRepairFieldError(data) {
  if (Array.isArray(data)) return 'ไม่รองรับการส่งหลายรายการ'
  if (!data || typeof data !== 'object') {
    return 'ข้อมูลใบแจ้งซ่อมไม่ถูกต้อง'
  }
  const problem = cleanText(data.problem_description)
  const reporter = cleanText(data.reported_by)
  const serial = cleanText(data.cylinder_serial)
  const mc = cleanText(data.machine_mc)
  const tech = cleanText(data.technician_name)
  const status = cleanText(data.status || 'PENDING').toUpperCase()

  if (!problem) return 'กรุณาระบุรายละเอียดอาการเสีย'
  if (problem.length > PUBLIC_REPAIR_MAX_TEXT) return 'รายละเอียดอาการเสียยาวเกินไป'
  const longField = [...PUBLIC_REPAIR_FIELDS].find((key) => cleanText(data[key]).length > PUBLIC_REPAIR_MAX_TEXT)
  if (longField) return 'ข้อมูลในใบแจ้งซ่อมยาวเกินไป'
  if (!reporter) return 'กรุณาระบุชื่อผู้แจ้งซ่อม'
  if (reporter.length > PUBLIC_REPAIR_MAX_NAME) return 'ชื่อผู้แจ้งซื้อยาวเกินไป'
  if (!serial && !mc) return 'ไม่พบซีเรียลกระบอกหรือรหัสเครื่อง'
  if (serial.length > PUBLIC_REPAIR_MAX_NAME || mc.length > PUBLIC_REPAIR_MAX_NAME) {
    return 'ซีเรียลหรือรหัสเครื่องยาวเกินไป'
  }
  if (!PUBLIC_REPAIR_STATUSES.has(status)) return 'สถานะใบแจ้งซ่อมไม่ถูกต้อง'
  if (status === 'APPROVED' && !tech) return 'งานง่ายต้องระบุชื่อช่างผู้รับผิดชอบ'
  if (tech.length > PUBLIC_REPAIR_MAX_NAME) return 'ชื่อช่างยาวเกินไป'
  return null
}

function buildPublicRepairPayload(data, now = new Date()) {
  const out = {}
  for (const key of PUBLIC_REPAIR_FIELDS) {
    if (data[key] === undefined || data[key] === null) continue
    out[key] = cleanText(data[key])
  }
  const status = cleanText(out.status || 'PENDING').toUpperCase()
  out.status = status
  if (status === 'APPROVED') {
    out.approved_by = 'ผู้แจ้งซ่อม (งานง่าย)'
    out.approved_at = now.toISOString()
    out.approval_notes = 'งานทั่วไป/งานง่าย (เลือกช่างตรง)'
  } else {
    delete out.technician_name
    delete out.approved_by
    delete out.approved_at
    delete out.approval_notes
  }
  return out
}

export function validatePublicRepairInsert(data) {
  const error = publicRepairFieldError(data)
  if (error) return { ok: false, error }
  return { ok: true, value: buildPublicRepairPayload(data) }
}

export async function generatePublicRequestNo(db, now = new Date(), random = Math.random, reservedSet = null) {
  const bkk = new Date(now.getTime() + 7 * 60 * 60 * 1000) // Asia/Bangkok
  const prefix = `RR${bkk.getUTCFullYear()}${String(bkk.getUTCMonth() + 1).padStart(2, '0')}-`
  try {
    const row = await db
      .prepare('SELECT request_no FROM repair_requests WHERE request_no LIKE ? ORDER BY request_no DESC LIMIT 1')
      .bind(`${prefix}%`)
      .first()
    let seq = parseInt(String(row?.request_no || '').slice(prefix.length), 10) || 0
    if (reservedSet && typeof reservedSet.forEach === 'function') {
      reservedSet.forEach((existingNo) => {
        if (String(existingNo || '').startsWith(prefix)) {
          const parsedSeq = parseInt(String(existingNo).slice(prefix.length), 10)
          if (Number.isFinite(parsedSeq) && parsedSeq > seq) seq = parsedSeq
        }
      })
    }
    for (let attempt = 0; attempt < 10; attempt++) {
      const candidate = `${prefix}${String(seq + 1 + attempt).padStart(4, '0')}`
      if (reservedSet?.has?.(candidate)) continue
      const taken = await db.prepare('SELECT id FROM repair_requests WHERE request_no = ? LIMIT 1').bind(candidate).first()
      if (!taken) return candidate
    }
    return `${prefix}${String(seq + 1).padStart(4, '0')}-${Math.floor(10 + random() * 90)}`
  } catch {
    return `${prefix}${String(Math.floor(1000 + random() * 9000))}`
  }
}

// --- Public spare-needle requisition (anon QR flow): spare_needle_requests insert only ---
// Same narrow exception as the repair insert: one row, a fixed field list, and
// id/request_no/status/timestamps owned by the server. Anon reads and updates stay 401.
const PUBLIC_SPARE_TABLE = 'spare_needle_requests'
const PUBLIC_SPARE_MAX_NAME = 200
const PUBLIC_SPARE_MAX_SHORT = 50
const PUBLIC_SPARE_MAX_TEXT = 4000
const PUBLIC_SPARE_MAX_QTY = 9999
const PUBLIC_SPARE_TRACK_KEYS = {
  dial: ['single', 't1', 't2', 'singker', 'sinker'],
  cylinder: ['t1', 't2', 't3', 't4'],
}

export function isPublicSpareInsertRequest({ table, action }) {
  if (String(table) !== PUBLIC_SPARE_TABLE) return false
  return String(action || 'select').toLowerCase() === 'insert'
}

export function parsePublicSpareTracks(raw) {
  let parsed = raw
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed)
    } catch {
      return null
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  const out = {}
  let total = 0
  for (const [group, keys] of Object.entries(PUBLIC_SPARE_TRACK_KEYS)) {
    const source = parsed[group] && typeof parsed[group] === 'object' ? parsed[group] : {}
    out[group] = {}
    for (const key of keys) {
      const qty = Number(source[key])
      const safe = Number.isFinite(qty) && qty > 0 ? Math.min(Math.floor(qty), PUBLIC_SPARE_MAX_QTY) : 0
      out[group][key] = safe
      total += safe
    }
  }
  return total > 0 ? out : null
}

function publicSpareFieldError(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return 'ข้อมูลคำขอเบิกเข็มไม่ถูกต้อง'
  const technician = cleanText(data.technician_name)
  const mc = cleanText(data.machine_mc)
  const serial = cleanText(data.cylinder_serial)
  if (!technician) return 'กรุณาเลือกชื่อช่างผู้ขอเบิก'
  if (technician.length > PUBLIC_SPARE_MAX_NAME) return 'ชื่อช่างยาวเกินไป'
  if (!serial && !mc) return 'ไม่พบซีเรียลกระบอกหรือรหัสเครื่อง'
  if (mc.length > PUBLIC_SPARE_MAX_NAME || serial.length > PUBLIC_SPARE_MAX_NAME) {
    return 'ซีเรียลหรือรหัสเครื่องยาวเกินไป'
  }
  if (cleanText(data.gauge).length > PUBLIC_SPARE_MAX_SHORT || cleanText(data.shift).length > PUBLIC_SPARE_MAX_SHORT) {
    return 'ข้อมูลในใบเบิกยาวเกินไป'
  }
  if (cleanText(data.request_comment).length > PUBLIC_SPARE_MAX_TEXT) return 'หมายเหตุยาวเกินไป'
  if (!parsePublicSpareTracks(data.tracks_requested)) {
    return 'กรุณาติ๊กเลือก Track เข็มที่ต้องการเบิกอย่างน้อย 1 รายการ'
  }
  return null
}

export function validatePublicSpareInsert(data) {
  if (Array.isArray(data) && data.length > 1) return { ok: false, error: 'ไม่รองรับการส่งหลายรายการ' }
  const record = Array.isArray(data) ? data[0] : data
  const error = publicSpareFieldError(record)
  if (error) return { ok: false, error }
  return { ok: true, value: { record, tracks: parsePublicSpareTracks(record.tracks_requested) } }
}

export async function generatePublicSpareRequestNo(db, now = new Date(), random = Math.random) {
  const bkk = new Date(now.getTime() + 7 * 60 * 60 * 1000) // Asia/Bangkok
  const datePart = `${String(bkk.getUTCFullYear()).slice(-2)}${String(bkk.getUTCMonth() + 1).padStart(2, '0')}${String(bkk.getUTCDate()).padStart(2, '0')}`
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = `SNR-${datePart}-${Math.floor(1000 + random() * 9000)}`
    try {
      const taken = await db.prepare('SELECT id FROM spare_needle_requests WHERE id = ? LIMIT 1').bind(candidate).first()
      if (!taken) return candidate
    } catch {
      return candidate
    }
  }
  return null
}

function buildPublicSpareInsertPayload({ record, tracks }, requestNo, now = new Date()) {
  const stamp = now.toISOString()
  return {
    id: requestNo,
    request_no: requestNo,
    machine_mc: cleanText(record.machine_mc),
    cylinder_serial: cleanText(record.cylinder_serial),
    gauge: cleanText(record.gauge),
    technician_name: cleanText(record.technician_name),
    shift: cleanText(record.shift) || 'กะเช้า',
    tracks_requested: tracks,
    request_comment: cleanText(record.request_comment),
    status: 'PENDING',
    issued_items: [],
    issuer_name: '',
    issuer_comment: '',
    prepared_at: null,
    acknowledged_at: null,
    created_at: stamp,
    updated_at: stamp,
  }
}

// --- Server-side data guards: never leak credentials to non-admin ---------
const SECRET_SUBFIELD_RE = /^(.*_)?(token|secret|api_?key|client_secret|password|private(_key)?)$/i
const SECRET_ROW_KEYS = new Set(['cfg_cloudflare_api_token'])
const JSON_SECRET_KEYS = new Set(['line_settings', 'telegram_settings', 'gemini_settings'])
const PII_APP_CONFIG_KEYS = new Set(['technicians', 'line_contacts'])
const TECHNICIAN_SAFE_FIELDS = new Set(['id', 'Technician_ID', 'Name', 'name', 'SkillLevel', 'Specialization', 'Status'])
// Fields hidden from non-admins. A non-admin write echoes back only the safe
// projection, so a merge restores these from the stored value by technician id.
const TECHNICIAN_ROUTING_FIELDS = new Set(['Line_ID', 'line_id', 'Telegram_ID', 'telegram_id'])
const TECHNICIAN_PII_FIELDS = [
  'Line_ID',
  'line_id',
  'Telegram_ID',
  'telegram_id',
  'Phone',
  'phone',
  'User_ID',
  'user_id',
  'Avatar_URL',
  'avatar_url',
]
const SYS_TECHNICIANS_WO_ID = 'SYS_TECHNICIANS'
const EMPTY_TECHNICIAN_REGISTRY_ERROR =
  'ไม่อนุญาต: ทะเบียนช่างว่างเปล่า (การอ่านค่าอาจล้มเหลว) กรุณาลองใหม่'
// A failed read cannot prove the incoming write is harmless: writing the
// redacted projection back would silently delete stored PII.
const TECHNICIAN_READ_FAILED_ERROR =
  'ไม่อนุญาต: ไม่สามารถอ่านทะเบียนช่างได้ชั่วคราว กรุณาลองใหม่'
const APP_CONFIG_READ_FAILED_ERROR =
  'ไม่อนุญาต: ไม่สามารถตรวจสอบข้อมูลการตั้งค่าได้ชั่วคราว กรุณาลองใหม่'
const SPAREPART_VERSION_READ_FAILED_ERROR =
  'ไม่สามารถตรวจสอบเวอร์ชันอะไหล่ได้ชั่วคราว กรุณาลองใหม่อีกครั้ง'
const WORKORDER_READ_FAILED_ERROR =
  'ไม่สามารถตรวจสอบข้อมูลใบสั่งงานได้ชั่วคราว กรุณาลองใหม่'
const EMPTY_REGISTRY_WRITE = Object.freeze({ ok: false, reason: 'EMPTY_REGISTRY_WRITE' })
const STOCK_TXN_GENERIC_UPDATE_ERROR =
  'ไม่อนุญาต: แก้ไขรายการเคลื่อนไหวสต็อกผ่าน generic API ไม่ได้ กรุณาใช้ endpoint สต็อกแบบ atomic'
const STOCK_TXN_GENERIC_DELETE_ERROR =
  'ไม่อนุญาต: ลบรายการเคลื่อนไหวสต็อกผ่าน generic API ไม่ได้ กรุณาใช้ endpoint สต็อกแบบ atomic'

const SESSION_CONFIG_KEY_RE = /^(cfg_)?line_(login_session|login_bind|magic|exchange|oauth_cb)_/i
const LINE_SECURITY_FIELDS = new Set([
  'channel_access_token',
  'channel_secret',
  'channel_id',
  'notify_token',
  'needle_keeper_notify_token',
  'login_enabled',
  'login_channel_id',
  'login_channel_secret',
  'login_callback_url',
  'login_default_role',
  'login_mode',
  'supervisors',
  'supervisor_line_id',
  'needle_keeper_user_id',
  'needle_keepers',
  'technicians',
  'target_group_id',
  'app_base_url',
])
const TELEGRAM_SECURITY_FIELDS = new Set([
  'bot_token',
  'app_base_url',
  'admins',
  'supervisors',
  'supervisor_chat_id',
  'technician_chat_id',
  'technicians',
  'needle_keepers',
])
const GEMINI_SECURITY_FIELDS = new Set(['apiKey'])

function normalizeAppConfigKey(key) {
  return String(key ?? '').trim().toLowerCase()
}

export function isSecretAppConfigKey(key) {
  const k = normalizeAppConfigKey(key)
  if (SECRET_ROW_KEYS.has(k) || JSON_SECRET_KEYS.has(k)) return true
  if (SESSION_CONFIG_KEY_RE.test(k)) return true
  return /token|secret|api[_-]?key|client_secret|password|private/i.test(k)
}

// Redact secret subfields inside known JSON config values.
// Returns the (possibly unchanged) value, or null when the whole row is secret.
export function redactAppConfigValue(key, value) {
  const normalizedKey = normalizeAppConfigKey(key)
  if (PII_APP_CONFIG_KEYS.has(normalizedKey)) {
    return redactPiiAppConfigValue(key, value)
  }
  if (!JSON_SECRET_KEYS.has(normalizedKey)) {
    return isSecretAppConfigKey(key) ? null : value
  }
  if (typeof value !== 'string') return value
  let parsed
  try {
    parsed = JSON.parse(value)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object') return null
  const out = Array.isArray(parsed) ? [...parsed] : { ...parsed }
  for (const k of Object.keys(out)) {
    if (SECRET_SUBFIELD_RE.test(k)) delete out[k]
  }
  return JSON.stringify(out)
}

function redactPiiAppConfigValue(key, value) {
  if (!PII_APP_CONFIG_KEYS.has(String(key).trim().toLowerCase()) || typeof value !== 'string') return value
  let parsed
  try {
    parsed = JSON.parse(value)
  } catch {
    return '[]'
  }
  if (!Array.isArray(parsed)) return '[]'
  const safe = parsed.map((entry) => {
    if (!entry || typeof entry !== 'object') return entry
    const out = {}
    for (const [field, fieldValue] of Object.entries(entry)) {
      if (isTechniciansConfigKey(key)) {
        if (TECHNICIAN_SAFE_FIELDS.has(field)) out[field] = fieldValue
      } else if (!/user_id|line_id|phone|telegram|chat_id/i.test(field)) {
        out[field] = fieldValue
      }
    }
    return out
  })
  return JSON.stringify(safe)
}

function isTechniciansConfigKey(key) {
  return String(key ?? '').trim().toLowerCase() === 'technicians'
}

function isBlankPiiValue(value) {
  if (value === undefined || value === null) return true
  return String(value).trim() === ''
}

// First non-blank identity wins: a cleared `id` must not shadow Technician_ID.
function technicianEntryId(entry) {
  if (!entry || typeof entry !== 'object') return ''
  for (const candidate of [entry.id, entry.Technician_ID]) {
    if (candidate === undefined || candidate === null) continue
    const value = String(candidate).trim()
    if (value) return value
  }
  return ''
}

// Identity-ish markers only: a bare `status` (PM schedule items, stock rows and
// many other arrays carry it) must never make a write look like a technician
// registry, or an unrelated write fails closed when the guard read fails.
const TECHNICIAN_ENTRY_MARKERS = new Set(['technician_id', 'skilllevel', 'specialization'])

function isTechnicianEntryShape(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false
  const keys = Object.keys(entry).map((k) => String(k).toLowerCase())
  if (keys.some((k) => TECHNICIAN_ENTRY_MARKERS.has(k))) return true
  // Legacy registries may only carry `{ id, Name }` (no Technician_ID).
  return keys.includes('id') && keys.includes('name')
}

// Used when the target key cannot be read: a payload that parses to a
// technician registry is still recognisable as a technicians write.
function looksLikeTechnicianRegistry(value) {
  let parsed = value
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed)
    } catch {
      return false
    }
  }
  return Array.isArray(parsed) && parsed.some(isTechnicianEntryShape)
}

// An empty JSON array is never a work-order note. When the target row could not
// be read it cannot be proven harmless (writing it to SYS_TECHNICIANS wipes the
// roster), so a caller that cannot classify the target must fail closed.
function isEmptyJsonArray(value) {
  if (typeof value !== 'string') return false
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) && parsed.length === 0
  } catch {
    return false
  }
}

function isPossibleTechnicianWrite(data, filters) {
  if (isTechniciansConfigKey(getRecordAppConfigKey(data))) return true
  if (Array.isArray(filters)) {
    const targetsKey = filters.some((f) => {
      if (!f || typeof f !== 'object') return false
      if (String(f.column ?? '').trim().toLowerCase() !== 'key') return false
      const op = String(f.op || 'eq').toLowerCase()
      if (op === 'in') return Array.isArray(f.value) && f.value.some(isTechniciansConfigKey)
      return isTechniciansConfigKey(f.value)
    })
    if (targetsKey) return true
  }
  const valueField = getFieldCaseInsensitive(data, 'value')
  return valueField.has && looksLikeTechnicianRegistry(valueField.value)
}

function resolveWorkOrderRowId(row) {
  if (!row || typeof row !== 'object') return ''
  return String(row.WO_ID ?? row.wo_id ?? row.Job_ID ?? row.job_id ?? row.id ?? '').trim()
}

// Recognises technician-registry payloads from content as well as RecordID:
// the legacy SYS_TECHNICIANS row is stored under a UUID `id`, so audit rows
// keyed by that UUID still carry its Comment roster and must be redacted.
function isTechnicianRegistryAuditPayload(recId, payload) {
  if (String(recId || '').trim().toUpperCase() === SYS_TECHNICIANS_WO_ID) return true
  if (payload === null || payload === undefined) return false
  if (typeof payload === 'string') {
    const trimmed = payload.trim()
    if (!trimmed) return false
    try {
      return isTechnicianRegistryAuditPayload(recId, JSON.parse(trimmed))
    } catch {
      return false
    }
  }
  if (typeof payload !== 'object' || Array.isArray(payload)) return false
  if (resolveWorkOrderRowId(payload).toUpperCase() === SYS_TECHNICIANS_WO_ID) return true
  const commentField = getFieldCaseInsensitive(payload, 'Comment')
  if (!commentField.has) return false
  return looksLikeTechnicianRegistry(commentField.value) || isEmptyJsonArray(commentField.value)
}

function isEmptyRegistryWrite(result) {
  return (
    Boolean(result) &&
    typeof result === 'object' &&
    !Array.isArray(result) &&
    result.ok === false &&
    result.reason === 'EMPTY_REGISTRY_WRITE'
  )
}

// Restores technician PII a non-admin never received (the read projection keeps
// only TECHNICIAN_SAFE_FIELDS). Without this, write-back of a redacted roster
// deletes Line_ID/Telegram_ID/Phone/User_ID for every technician.
// Non-PII edits win, non-blank incoming PII wins, technicians absent from
// `incoming` stay deleted, and an unparseable shape passes through untouched.
// Non-admin callers with the `settings` menu permission may edit LINE /
// Telegram / Gemini settings, but their reads come back with secret subfields
// redacted. Restore any stored secret the client did not provide a new value for.
function parsePlainConfigObject(value) {
  let parsed = value
  if (typeof value === 'string') {
    try { parsed = JSON.parse(value) } catch { return null }
  }
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
}

function parseConfigArray(value) {
  let parsed = value
  if (typeof value === 'string') {
    try { parsed = JSON.parse(value) } catch { return null }
  }
  return Array.isArray(parsed) ? parsed : null
}

export function isProtectedAppConfigPayloadValid(key, value) {
  const normalizedKey = normalizeAppConfigKey(key)
  if (JSON_SECRET_KEYS.has(normalizedKey)) return parsePlainConfigObject(value) !== null
  if (PII_APP_CONFIG_KEYS.has(normalizedKey)) return parseConfigArray(value) !== null
  return true
}

function preserveNonAdminConfigSecurityFields(key, incoming, live) {
  const normalizedKey = normalizeAppConfigKey(key)
  const protectedFields = normalizedKey === 'line_settings'
    ? LINE_SECURITY_FIELDS
    : (normalizedKey === 'telegram_settings'
      ? TELEGRAM_SECURITY_FIELDS
      : (normalizedKey === 'gemini_settings' ? GEMINI_SECURITY_FIELDS : null))
  if (!protectedFields) return incoming
  const incomingObj = parsePlainConfigObject(incoming)
  if (!incomingObj) return incoming
  const liveObj = parsePlainConfigObject(live) || {}
  const out = { ...incomingObj }
  for (const field of protectedFields) {
    if (Object.prototype.hasOwnProperty.call(liveObj, field)) out[field] = liveObj[field]
    else delete out[field]
  }
  return typeof incoming === 'string' ? JSON.stringify(out) : out
}

export function mergeSecretAppConfigValue(key, incoming, live) {
  if (!JSON_SECRET_KEYS.has(normalizeAppConfigKey(key))) return incoming
  const returnsString = typeof incoming === 'string'
  let incomingObj = incoming
  let liveObj = live
  if (returnsString) {
    try { incomingObj = JSON.parse(incoming) } catch { return incoming }
  }
  if (typeof liveObj === 'string') {
    try { liveObj = JSON.parse(liveObj) } catch { return incoming }
  }
  if (!incomingObj || typeof incomingObj !== 'object' || Array.isArray(incomingObj)) return incoming
  if (!liveObj || typeof liveObj !== 'object' || Array.isArray(liveObj)) return incoming
  const out = { ...incomingObj }
  for (const [k, v] of Object.entries(liveObj)) {
    if (!SECRET_SUBFIELD_RE.test(k)) continue
    const current = out[k]
    if (current === undefined || current === null || (typeof current === 'string' && current.trim() === '')) {
      out[k] = v
    }
  }
  return returnsString ? JSON.stringify(out) : out
}

export function mergeTechnicianPiiValue(incoming, live) {
  const returnsString = typeof incoming === 'string'
  let incomingList = incoming
  if (returnsString) {
    try {
      incomingList = JSON.parse(incoming)
    } catch {
      return incoming
    }
  }
  if (!Array.isArray(incomingList)) return incoming

  let liveList = live
  if (typeof liveList === 'string') {
    try {
      liveList = JSON.parse(liveList)
    } catch {
      return incoming
    }
  }
  if (!Array.isArray(liveList)) return incoming

  // A failed/empty read must not wipe a populated registry (admins bypass this).
  if (incomingList.length === 0 && liveList.length > 0) return { ...EMPTY_REGISTRY_WRITE }

  const storedById = new Map()
  for (const stored of liveList) {
    const id = technicianEntryId(stored)
    if (!id || storedById.has(id)) continue
    storedById.set(id, stored)
  }

  const seenIds = new Set()
  const merged = []
  for (const entry of incomingList) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      merged.push(entry)
      continue
    }
    const id = technicianEntryId(entry)
    // Duplicate ids collapse to the first occurrence (and are merged once).
    if (id) {
      if (seenIds.has(id)) continue
      seenIds.add(id)
    }
    const stored = id ? storedById.get(id) : undefined
    if (!stored) {
      // C14 residual: non-admins adding a new technician cannot set routing IDs or tombstones.
      const sanitizedNew = { ...entry }
      for (const field of TECHNICIAN_ROUTING_FIELDS) delete sanitizedNew[field]
      delete sanitizedNew.Line_ID_Cleared
      delete sanitizedNew.Telegram_ID_Cleared
      merged.push(sanitizedNew)
      continue
    }
    const out = { ...entry }
    // C12 + C14 (Option A): non-admins cannot clear OR replace stored
    // Line_ID/Telegram_ID routing IDs or their *_Cleared tombstones.
    // Routing fields always revert to the stored values; other PII fields
    // still restore only when blank.
    for (const field of TECHNICIAN_PII_FIELDS) {
      if (TECHNICIAN_ROUTING_FIELDS.has(field)) {
        if (Object.prototype.hasOwnProperty.call(stored, field)) out[field] = stored[field]
        else delete out[field]
        continue
      }
      if (!isBlankPiiValue(out[field])) continue
      if (isBlankPiiValue(stored[field])) continue
      out[field] = stored[field]
    }
    if (stored.Line_ID_Cleared === true) out.Line_ID_Cleared = true
    else if (out.Line_ID_Cleared === true || Object.prototype.hasOwnProperty.call(stored, 'Line_ID_Cleared')) {
      out.Line_ID_Cleared = Boolean(stored.Line_ID_Cleared)
    }
    if (stored.Telegram_ID_Cleared === true) out.Telegram_ID_Cleared = true
    else if (out.Telegram_ID_Cleared === true || Object.prototype.hasOwnProperty.call(stored, 'Telegram_ID_Cleared')) {
      out.Telegram_ID_Cleared = Boolean(stored.Telegram_ID_Cleared)
    }
    merged.push(out)
  }

  return returnsString ? JSON.stringify(merged) : merged
}

const NON_ADMIN_TECHNICIAN_RENAME_ERROR = 'ไม่อนุญาต: เฉพาะ Admin เท่านั้นที่เปลี่ยนชื่อ ลบ หรือแทนที่ช่างได้'

export function hasTechnicianRename(incoming, live) {
  let incomingList = incoming
  if (typeof incomingList === 'string') {
    try {
      incomingList = JSON.parse(incomingList)
    } catch {
      return false
    }
  }
  let liveList = live
  if (typeof liveList === 'string') {
    try {
      liveList = JSON.parse(liveList)
    } catch {
      return false
    }
  }
  if (!Array.isArray(incomingList) || !Array.isArray(liveList)) return false
  // Let the dedicated EMPTY_REGISTRY_WRITE guard return 409 for full-clear writes.
  if (incomingList.length === 0 && liveList.length > 0) return false

  const storedNameById = new Map()
  for (const stored of liveList) {
    const id = technicianEntryId(stored)
    if (!id || storedNameById.has(id)) continue
    storedNameById.set(id, String(stored?.Name ?? stored?.name ?? '').trim())
  }
  const incomingIds = new Set()
  for (const entry of incomingList) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
    const id = technicianEntryId(entry)
    if (id) incomingIds.add(id)
    if (!id || !storedNameById.has(id)) continue
    const oldName = storedNameById.get(id)
    if (!oldName) continue
    const hasNameKey = Object.prototype.hasOwnProperty.call(entry, 'Name') || Object.prototype.hasOwnProperty.call(entry, 'name')
    if (!hasNameKey) continue
    const nextName = String(entry?.Name ?? entry?.name ?? '').trim()
    if (nextName !== oldName) return true
  }
  // A14 round7: deleting or replacing an existing technician ID bypasses the
  // same-ID rename guard and leaves historical records pointing to the old name.
  for (const storedId of storedNameById.keys()) {
    if (!incomingIds.has(storedId)) return true
  }
  return false
}

// C1: when the `appconfigs` row does not exist yet, the legacy workorders row
// (WO_ID='SYS_TECHNICIANS') is the only place the full roster still lives. The
// client's self-heal / first save carries the PII-redacted projection it read,
// so the first write must merge the legacy roster or the registry loses PII for
// good. A failed read cannot prove the payload is complete: fail closed.
async function mergeLegacyTechnicianPiiForWrite(db, value) {
  let legacyRow
  try {
    legacyRow = await db
      .prepare('SELECT "Comment" FROM "workorders" WHERE "WO_ID" = \'SYS_TECHNICIANS\' LIMIT 1')
      .first()
  } catch {
    return { ok: false, status: 503, error: TECHNICIAN_READ_FAILED_ERROR }
  }
  const stored = getFieldCaseInsensitive(legacyRow, 'Comment')
  if (stored.has && hasTechnicianRename(value, stored.value)) {
    return { ok: false, status: 403, error: NON_ADMIN_TECHNICIAN_RENAME_ERROR }
  }
  const merged = stored.has ? mergeTechnicianPiiValue(value, stored.value) : value
  if (isEmptyRegistryWrite(merged)) {
    return { ok: false, status: 409, error: EMPTY_TECHNICIAN_REGISTRY_ERROR }
  }
  return { ok: true, value: merged }
}

function redactTechnicianValueForRole(role, value) {
  return role === 'admin' ? value : redactPiiAppConfigValue('technicians', value)
}

const USER_AUDIT_PII_KEYS = new Set([
  'line_user_id',
  'line_display_name',
  'line_picture_url',
])

function stripHashFields(row) {
  if (!row || typeof row !== 'object') return row
  const safe = {}
  for (const [k, v] of Object.entries(row)) {
    const lower = String(k).toLowerCase()
    if (lower === 'password_hash' || lower === 'password_salt') continue
    safe[k] = v
  }
  return safe
}

function stripUserAuditPiiFields(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return row
  const safe = {}
  for (const [k, v] of Object.entries(row)) {
    if (USER_AUDIT_PII_KEYS.has(String(k).toLowerCase())) continue
    safe[k] = v
  }
  return safe
}

function getRecordAppConfigKey(rec) {
  if (!rec || typeof rec !== 'object') return ''
  if (typeof rec.key === 'string' && rec.key) return rec.key
  for (const [k, v] of Object.entries(rec)) {
    if (String(k).toLowerCase() === 'key' && typeof v === 'string' && v) return v
  }
  return ''
}

// Strip/redact sensitive fields for non-admin readers. Admin sees everything.
export function sanitizeRowForRole(table, row, role, options = {}) {
  if (!row || role === 'admin') return row
  const normTable = String(table || '').toLowerCase()
  if (normTable === 'users') {
    const safe = stripHashFields(row)
    return options?.allowUserLinePii ? safe : stripUserAuditPiiFields(safe)
  }
  if (normTable === 'appconfigs') {
    const keyVal = getRecordAppConfigKey(row)
    const valueKey = Object.keys(row).find((k) => String(k).toLowerCase() === 'value')
    if (!valueKey) {
      return isSecretAppConfigKey(keyVal) ? null : row
    }
    const rawValue = row[valueKey]
    const redacted = redactAppConfigValue(keyVal, rawValue)
    if (redacted === null) return null
    return redacted === rawValue ? row : { ...row, [valueKey]: redacted }
  }
  // The legacy technician registry also lives on a workorders row
  // (WO_ID='SYS_TECHNICIANS'). Redact its Comment JSON through the same
  // technician-safe projection instead of returning raw PII.
  if (normTable === 'workorders') {
    if (resolveWorkOrderRowId(row) !== SYS_TECHNICIANS_WO_ID) return row
    const commentField = getFieldCaseInsensitive(row, 'Comment')
    if (!commentField.has) return row
    const redactedComment = redactTechnicianValueForRole(role, commentField.value)
    if (redactedComment === commentField.value) return row
    const commentKey = Object.keys(row).find((k) => String(k).toLowerCase() === 'comment')
    return commentKey === undefined ? row : { ...row, [commentKey]: redactedComment }
  }
  if (normTable === 'auditlogs') {
    const recId = String(row.RecordID || row.recordid || '')
    const oldKey = Object.keys(row).find((k) => String(k).toLowerCase() === 'oldvalue')
    const newKey = Object.keys(row).find((k) => String(k).toLowerCase() === 'newvalue')
    const isTechnicianAudit = isTechnicianRegistryAuditPayload(recId, oldKey ? row[oldKey] : null)
      || isTechnicianRegistryAuditPayload(recId, newKey ? row[newKey] : null)
    const moduleName = String(row.Module || row.module || '').trim().toUpperCase()
    const isUserAudit = moduleName === 'USER'
      || [oldKey, newKey].some((key) => {
        const raw = key ? row[key] : null
        if (typeof raw !== 'string' || !raw.trim().startsWith('{')) return false
        try {
          const parsed = JSON.parse(raw)
          return Boolean(parsed && typeof parsed === 'object'
            && Object.keys(parsed).some((k) => USER_AUDIT_PII_KEYS.has(String(k).toLowerCase())))
        } catch {
          return false
        }
      })
    if (!isTechnicianAudit && !isUserAudit) return row
    const redactAuditJson = (raw) => {
      if (typeof raw !== 'string' || !raw.trim().startsWith('{')) return raw
      try {
        const parsed = JSON.parse(raw)
        let nextObj = parsed
        if (isUserAudit || (parsed && typeof parsed === 'object' && Object.keys(parsed).some((k) => USER_AUDIT_PII_KEYS.has(String(k).toLowerCase())))) {
          nextObj = stripUserAuditPiiFields(nextObj)
        }
        if (isTechnicianAudit) {
          const cField = getFieldCaseInsensitive(nextObj, 'Comment')
          if (cField.has) {
            const redacted = redactTechnicianValueForRole(role, cField.value)
            if (redacted !== cField.value) {
              const cKey = Object.keys(nextObj).find((k) => String(k).toLowerCase() === 'comment')
              nextObj = { ...nextObj, [cKey]: redacted }
            }
          }
        }
        if (nextObj === parsed) return raw
        return JSON.stringify(nextObj)
      } catch {
        return raw
      }
    }
    const next = { ...row }
    if (oldKey && next[oldKey] !== undefined) next[oldKey] = redactAuditJson(next[oldKey])
    if (newKey && next[newKey] !== undefined) next[newKey] = redactAuditJson(next[newKey])
    return next
  }
  return row
}

function extractAppConfigKeys(data, filters) {
  const keys = []
  const push = (v) => {
    if (typeof v === 'string' && v) keys.push(v)
  }
  if (Array.isArray(data)) {
    data.forEach((d) => {
      if (typeof d === 'string') push(d)
      else push(getRecordAppConfigKey(d))
    })
  } else {
    push(getRecordAppConfigKey(data))
  }
  if (Array.isArray(filters)) {
    for (const f of filters) {
      if (String(f?.column || '').toLowerCase() === 'key') {
        const op = String(f?.op || 'eq').trim().toLowerCase()
        if (op === 'eq' || op === 'is') push(f.value)
        else if (op === 'in' && Array.isArray(f.value)) f.value.forEach(push)
      }
    }
  }
  return keys
}

function hasAmbiguousAppConfigKeyFilter(filters) {
  if (!Array.isArray(filters)) return false
  return filters.some((f) => {
    if (String(f?.column || '').toLowerCase() !== 'key') return false
    const op = String(f?.op || 'eq').trim().toLowerCase()
    return !(op === 'eq' || op === 'is' || op === 'in')
  })
}

// Tables whose writes are additionally governed by a menu permission.
// Other operational tables keep the existing role gate so existing staff flows
// are not changed without an explicit permission migration.
const WRITE_PERMISSION_BY_TABLE = {
  purchaseorders: ['purchasing'],
  spareparts: ['spareparts', 'stock', 'purchasing'],
  stocktransactions: ['stock', 'spareparts', 'purchasing'],
  machines: ['machines'],
  cylinders: ['cylinders'],
  workorders: ['workorders'],
  repair_requests: ['workorders'],
  pmplans: ['pm'],
  center_checks: ['pm'],
  centerchecks: ['pm'],
  needle_conditions: ['pm'],
  needleconditionchecks: ['pm'],
  checklist_configs: ['pm', 'settings'],
  needle_sets: ['needlestock'],
  needlesets: ['needlestock'],
  needle_history_logs: ['needlestock'],
  needlelogs: ['needlestock'],
  needle_configs: ['needlestock'],
  spare_needle_requests: ['needlestock'],
  spareneedlerequests: ['needlestock'],
  design_bom: ['designbom'],
  designboms: ['designbom'],
  kpi_settings: ['reports', 'settings', 'workorders'],
}

function requiredMenusForAppConfig(keysOrData, filters) {
  const keys = extractAppConfigKeys(keysOrData, filters)
    .map((key) => String(key || '').trim().toLowerCase())
    .filter(Boolean)
  if (keys.length === 0) return ['settings', 'webbuilder', 'workorders', 'pm', 'needlestock']
  const menus = new Set()
  for (const key of keys) {
    if (key === 'technicians' || key === 'line_contacts') {
      menus.add('workorders')
      menus.add('settings')
    } else if (key === 'web_builder_config') {
      menus.add('webbuilder')
    } else if (key === 'sparepart_categories') {
      menus.add('spareparts')
      menus.add('stock')
      menus.add('purchasing')
      menus.add('settings')
    } else if (key === 'line_settings' || key === 'telegram_settings') {
      menus.add('settings')
      menus.add('needlestock')
      menus.add('workorders')
    } else if (key === 'gemini_settings') {
      menus.add('settings')
    } else if (key === 'track_needle_config' || key.startsWith('needle_sets') || key.startsWith('needle_history_logs') || key === 'needle_configs' || key === 'spare_needle_requests') {
      menus.add('needlestock')
    } else if (key.startsWith('pm_monthly_schedule_') || key.includes('center_check') || key === 'needle_conditions' || key.startsWith('needle_condition_') || key === 'center_checks' || key === 'center_checks_initialized' || key === 'checklist_configs') {
      menus.add('pm')
    } else {
      menus.add('settings')
    }
  }
  return [...menus]
}

function requiredPermissionAction(action) {
  if (action === 'insert') return 'add'
  if (action === 'delete') return 'delete'
  return 'edit'
}

function isSettingsManagedSecretConfigKey(key) {
  return JSON_SECRET_KEYS.has(normalizeAppConfigKey(key))
}

function isAdminOnlySecretConfigKey(key) {
  return isSecretAppConfigKey(key) && !isSettingsManagedSecretConfigKey(key)
}

function hasSettingsWritePermission(action, permissions) {
  const actions = permissions && typeof permissions === 'object' ? permissions.settings : null
  if (!Array.isArray(actions)) return false
  if (actions.includes(requiredPermissionAction(action))) return true
  // AppConfig rows are singleton settings keys: an edit-only settings grant
  // must be able to create a missing key (the UI only gates these saves on edit).
  return action === 'insert' && actions.includes('edit')
}

function hasWorkordersWritePermission(permissions) {
  const actions = permissions && typeof permissions === 'object' ? permissions.workorders : null
  return Array.isArray(actions) && (actions.includes('add') || actions.includes('edit'))
}

function deleteFieldCaseInsensitive(record, key) {
  if (!record || typeof record !== 'object') return
  const wanted = String(key).toLowerCase()
  for (const k of Object.keys(record)) {
    if (String(k).toLowerCase() === wanted) delete record[k]
  }
}

// Write gate: admin can write anything; viewer nothing;
// other roles cannot touch users table or secret appconfig keys
// (prevents both secret theft via overwrite and secret clobbering via redacted read-back).
// Audit logs are written server-side only; purchasing requires the matching menu action.
export function canWriteTable(role, table, action, keysOrData, filters, permissions = null) {
  if (role === 'admin') return true
  if (role === 'viewer') return false
  const normTable = String(table || '').toLowerCase()
  if (normTable === 'users') return false
  if (normTable === 'auditlogs') return false
  if (normTable === 'appconfigs') {
    if (hasAmbiguousAppConfigKeyFilter(filters)) return false
    const keys = extractAppConfigKeys(keysOrData, filters)
    if (keys.some(isAdminOnlySecretConfigKey)) return false
    const normalizedKeys = keys.map(normalizeAppConfigKey)
    const hasGeminiSettings = normalizedKeys.includes('gemini_settings')
    const hasOnlyLineTelegramSettings = normalizedKeys.some((k) => k === 'line_settings' || k === 'telegram_settings')
      && !normalizedKeys.some((k) => JSON_SECRET_KEYS.has(k) && k !== 'line_settings' && k !== 'telegram_settings')
    if (keys.some(isSettingsManagedSecretConfigKey) && !hasSettingsWritePermission(action, permissions)) {
      const extraMenus = hasOnlyLineTelegramSettings && !hasGeminiSettings && action !== 'delete'
        ? ['needlestock', 'workorders']
        : []
      const extraGranted = extraMenus.some((menu) => {
        const menuActions = permissions && typeof permissions === 'object' ? permissions[menu] : null
        return Array.isArray(menuActions) && menuActions.includes('edit')
      })
      if (!extraGranted) return false
    }
  }
  const CYLINDER_INSPECTION_SYNC_FIELDS = ['Last_Check_Date', 'Last_Check_At', 'Status_Now']
  const cylinderSyncKeys = keysOrData && typeof keysOrData === 'object' && !Array.isArray(keysOrData)
    ? Object.keys(keysOrData)
    : []
  const isCylinderInspectionSync =
    normTable === 'cylinders' &&
    action === 'update' &&
    cylinderSyncKeys.some((key) => CYLINDER_INSPECTION_SYNC_FIELDS.includes(key)) &&
    cylinderSyncKeys.every((key) => CYLINDER_INSPECTION_SYNC_FIELDS.includes(key) || key === 'updated_at')
  if (isCylinderInspectionSync) {
    const pmActions = permissions && typeof permissions === 'object' ? permissions.pm : null
    if (Array.isArray(pmActions) && (pmActions.includes('add') || pmActions.includes('edit'))) return true
  }
  const requiredMenus = normTable === 'appconfigs'
    ? requiredMenusForAppConfig(keysOrData, filters)
    : WRITE_PERMISSION_BY_TABLE[normTable]
  if (requiredMenus) {
    const menus = Array.isArray(requiredMenus) ? requiredMenus : [requiredMenus]
    const actionNames = action === 'insert' && (['stocktransactions', 'spareparts'].includes(normTable) || normTable === 'appconfigs')
      ? ['add', 'edit']
      : [requiredPermissionAction(action)]
    const granted = permissions && typeof permissions === 'object' && menus.some((menu) => {
      const actions = permissions[menu]
      return Array.isArray(actions) && actionNames.some((name) => actions.includes(name))
    })
    // Missing permissions must fail closed for operational writes; a transient
    // live-user read failure must not re-open the old any-non-viewer write path.
    if (!granted) return false
  } else if (!['appconfigs', 'auditlogs'].includes(normTable)) {
    // Unknown/new tables fail closed for non-admins until an explicit menu
    // mapping is added above.
    return false
  }
  return true
}

function hasOwnField(record, key) {
  return Boolean(record) && Object.prototype.hasOwnProperty.call(record, key)
}

function getFieldCaseInsensitive(record, key) {
  if (!record || typeof record !== 'object') return { has: false, key: undefined, value: undefined }
  const wanted = String(key).toLowerCase()
  const actual = Object.keys(record).find((k) => k.toLowerCase() === wanted)
  return actual === undefined
    ? { has: false, key: undefined, value: undefined }
    : { has: true, key: actual, value: record[actual] }
}

function normalizeUsername(value) {
  return String(value ?? '').trim().toLowerCase()
}

// Collects equality targets for one filter column. `in` is included because a
// batch delete like id IN ('admin-1','other') still matches the last admin.
function extractFilterTargetValues(filters, column) {
  const values = []
  if (!Array.isArray(filters)) return values
  const wanted = String(column).toLowerCase()
  for (const f of filters) {
    const col = String(f?.column || '').trim().toLowerCase()
    if (col !== wanted) continue
    const op = String(f?.op || 'eq').trim().toLowerCase()
    if (op === 'eq' || op === 'is') {
      if (f.value !== undefined && f.value !== null && String(f.value).trim() !== '') {
        values.push(String(f.value))
      }
    } else if (op === 'in' && Array.isArray(f.value)) {
      for (const v of f.value) {
        if (v !== undefined && v !== null && String(v).trim() !== '') values.push(String(v))
      }
    }
  }
  return values
}

// true/false = filter safely identifies (or excludes) the admin row.
// null = target not identifiable, so the caller must fail closed.
function filterTargetsAdmin(admin, filters) {
  const idValues = extractFilterTargetValues(filters, 'id')
  const usernameValues = extractFilterTargetValues(filters, 'username')
  if (idValues.length > 0) {
    return idValues.some((value) => String(value) === String(admin?.id ?? ''))
  }
  if (usernameValues.length > 0) {
    const adminUsername = normalizeUsername(admin?.username)
    return Boolean(adminUsername) && usernameValues.some((value) => normalizeUsername(value) === adminUsername)
  }
  return null
}

// Does this payload remove admin capability? `currentRole`/`currentStatus`
// model untouched columns for partial updates (update) vs defaults for an
// upsert record (absent keys do not change an existing row).
function recordRemovesAdmin(record, currentRole, currentStatus) {
  const roleField = getFieldCaseInsensitive(record, 'role')
  const statusField = getFieldCaseInsensitive(record, 'status')
  const nextRole = roleField.has ? roleField.value : currentRole
  const nextStatus = statusField.has ? statusField.value : currentStatus
  return nextRole !== 'admin' || nextStatus === 'inactive'
}

// true/false = the upsert identifies (or safely excludes) the admin row.
// null = no identity value at all, so an ON CONFLICT update cannot be ruled out.
function upsertTargetsAdmin(record, onConflict, admin) {
  const conflictCol = String(onConflict || 'id').trim().toLowerCase()
  const candidates = [
    ['id', record?.id],
    ['username', record?.username],
  ]
  if (conflictCol && !candidates.some(([col]) => col === conflictCol)) {
    candidates.push([conflictCol, record?.[conflictCol]])
  }
  let identified = false
  for (const [col, value] of candidates) {
    if (value === undefined || value === null || String(value).trim() === '') continue
    identified = true
    if (col === 'id') {
      if (String(value) === String(admin?.id ?? '')) return true
    } else if (col === 'username') {
      const adminUsername = normalizeUsername(admin?.username)
      if (adminUsername && normalizeUsername(value) === adminUsername) return true
    } else if (
      String(value) === String(admin?.id ?? '') ||
      (normalizeUsername(admin?.username) && normalizeUsername(value) === normalizeUsername(admin?.username))
    ) {
      return true
    }
  }
  return identified ? false : null
}

function dataCouldRemoveAdmin(action, data) {
  if (action === 'delete') return true
  const records = Array.isArray(data) ? data : [data]
  return records.some((record) => {
    if (!record || typeof record !== 'object') return false
    const roleField = getFieldCaseInsensitive(record, 'role')
    const statusField = getFieldCaseInsensitive(record, 'status')
    if (roleField.has && roleField.value !== 'admin') return true
    if (statusField.has && statusField.value === 'inactive') return true
    return false
  })
}

export async function wouldRemoveLastActiveAdmin(db, action, data, filters, onConflict) {
  if (!['update', 'delete', 'upsert'].includes(action)) return false
  try {
    const stmt = db.prepare("SELECT id, username, role, status FROM users WHERE role = 'admin' AND (status IS NULL OR status != 'inactive')")
    const bound = typeof stmt?.bind === 'function' ? stmt.bind() : stmt
    const res = await bound.all()
    const admins = Array.isArray(res?.results) ? res.results : []
    if (admins.length === 0) return false

    if (action === 'upsert') {
      const records = Array.isArray(data) ? data : [data]
      const conflictCol = String(onConflict || 'id').trim().toLowerCase()
      const activeAdminIds = new Set(admins.map((admin) => String(admin.id)))
      let syntheticSeq = 0
      for (const record of records) {
        if (!record || typeof record !== 'object') continue
        // A conflict column other than id/username can still identify an admin
        // in a custom schema; fail closed rather than risk the last admin.
        if (!['id', 'username'].includes(conflictCol)) return true
        const roleField = getFieldCaseInsensitive(record, 'role')
        const statusField = getFieldCaseInsensitive(record, 'status')
        const removesAdmin = recordRemovesAdmin(record, 'admin', 'active')
        const matchedAdmins = []
        for (const admin of admins) {
          const target = upsertTargetsAdmin(record, onConflict, admin)
          // null: no id/username/conflict value -> fail closed rather than risk
          // an ON CONFLICT update against an active admin.
          if (removesAdmin && target === null) return true
          if (target) matchedAdmins.push(admin)
        }
        if (matchedAdmins.length > 0) {
          for (const admin of matchedAdmins) {
            const nextRole = roleField.has ? roleField.value : admin.role
            const nextStatus = statusField.has ? statusField.value : admin.status
            if (nextRole !== 'admin' || nextStatus === 'inactive') {
              activeAdminIds.delete(String(admin.id))
            }
          }
          continue
        }
        // A record that promotes/inserts an active admin offsets a demotion in
        // the same batch. Only count it when it does not target an existing
        // admin row (which was handled above).
        const promotesAdmin = roleField.has && roleField.value === 'admin'
          && !(statusField.has && statusField.value === 'inactive')
        if (promotesAdmin) {
          syntheticSeq += 1
          activeAdminIds.add(`new:${syntheticSeq}`)
        }
      }
      return activeAdminIds.size === 0 && admins.length > 0
    }

    if (action === 'update' && !recordRemovesAdmin(data, admins[0].role, admins[0].status)) {
      return false
    }

    const affected = admins.map((admin) => filterTargetsAdmin(admin, filters))
    // null: filters like role='admin' or a LIKE pattern cannot prove which rows
    // are affected, so a demotion/deletion must fail closed.
    if (affected.some((target) => target === null)) return true
    const affectedCount = affected.filter(Boolean).length
    return affectedCount > 0 && affectedCount >= admins.length
  } catch {
    // Cannot inspect the admin set: block only writes that could plausibly
    // remove admin capability rather than every users write.
    return dataCouldRemoveAdmin(action, data)
  }
}

// Atomic last-admin guards. The targeted-admin subquery reuses the statement's
// filter placeholders (callers rebind whereParams a second time) and compares
// the live admin count against every admin the statement could touch, so a
// multi-row demotion cannot remove the whole admin set in one statement.
function buildLastAdminTargetGuardSql(whereSql) {
  const filterCondition = String(whereSql || '').trim().replace(/^WHERE\s+/i, '').trim() || '1 = 1'
  const activeAdmin = `"role" = 'admin' AND ("status" IS NULL OR "status" != 'inactive')`
  return ` AND (
    (SELECT COUNT(*) FROM "users" WHERE ${activeAdmin}) = 0
    OR (SELECT COUNT(*) FROM "users" WHERE ${activeAdmin}) > (
      SELECT COUNT(*) FROM "users" WHERE ${activeAdmin} AND (${filterCondition})
    )
  )`
}

function buildLastAdminUpsertGuardSql(tableName) {
  const ref = `"${tableName}"`
  return `(${ref}."role" != 'admin' OR (${ref}."status" IS NOT NULL AND ${ref}."status" = 'inactive') OR (SELECT COUNT(*) FROM "users" AS u WHERE u."role" = 'admin' AND (u."status" IS NULL OR u."status" != 'inactive')) > 1)`
}

// Columns whose values must never be used as a filter/order key by non-admins.
// SELECT hides the value, but row counts (or ordering + LIMIT) would still act
// as an oracle that reveals it character by character.
const RESTRICTED_QUERY_COLUMNS = {
  users: new Set(['password_hash', 'password_salt', 'line_user_id', 'line_display_name', 'line_picture_url']),
  appconfigs: new Set(['value']),
  auditlogs: new Set(['oldvalue', 'newvalue', 'comment']),
  workorders: new Set(['comment']),
}

export function isRestrictedQueryColumn(table, column) {
  const columns = RESTRICTED_QUERY_COLUMNS[String(table || '').toLowerCase()]
  if (!columns) return false
  return columns.has(String(column || '').trim().toLowerCase())
}

// Count oracle guard: non-admins may not filter COUNT(*) on password hashes or appconfigs values/secrets.
export function canCountWithFilters(role, table, filters) {
  if (role === 'admin') return true
  if (!Array.isArray(filters) || filters.length === 0) return true
  const normTable = String(table || '').toLowerCase()
  if (normTable === 'users') {
    for (const f of filters) {
      if (isRestrictedQueryColumn('users', f?.column)) return false
    }
    return true
  }
  if (normTable === 'auditlogs') {
    return !filters.some((f) => isRestrictedQueryColumn('auditlogs', f?.column))
  }
  if (normTable === 'workorders') {
    return !filters.some((f) => isRestrictedQueryColumn('workorders', f?.column))
  }
  if (normTable === 'appconfigs') {
    for (const f of filters) {
      const col = String(f?.column || '').trim().toLowerCase()
      const op = String(f?.op || 'eq').trim().toLowerCase()
      if (isRestrictedQueryColumn('appconfigs', col)) return false
      if (col === 'key' || col === 'id') {
        if (op === 'eq' || op === 'is') {
          if (isSecretAppConfigKey(f?.value)) return false
        } else if (op === 'in' && Array.isArray(f?.value)) {
          if (f.value.some(isSecretAppConfigKey)) return false
        } else {
          return false
        }
      }
    }
    return true
  }
  return true
}

function buildSelectColumns(select) {
  const raw = String(select || '*').trim()
  if (raw === '*') return '*'
  return raw
    .split(',')
    .map((c) => c.trim())
    .map((c) => (c === '*' ? '*' : quoteIdent(c, 'column name')))
    .join(', ')
}

function selectIncludesColumn(select, column) {
  const wanted = String(column).toLowerCase()
  return String(select || '*')
    .split(',')
    .map((c) => String(c).trim().toLowerCase())
    .some((c) => c === '*' || c === wanted || c === `"${wanted}"`)
}

// Drops columns the server injected only to classify a row (never sent by the
// client), so the response projection matches what the caller asked for.
function stripInjectedColumns(rows, columns) {
  const wanted = new Set(columns.map((c) => String(c).toLowerCase()))
  return rows.map((row) => {
    if (!row || typeof row !== 'object') return row
    const out = {}
    for (const [k, v] of Object.entries(row)) {
      if (wanted.has(String(k).toLowerCase())) continue
      out[k] = v
    }
    return out
  })
}

function buildWhere(filters) {
  const whereClauses = []
  const whereParams = []

  if (Array.isArray(filters) && filters.length > 0) {
    for (const f of filters) {
      const col = quoteIdent(f.column, 'filter column')
      const op = (f.op || 'eq').toLowerCase()
      const val = f.value

      if (op === 'eq') {
        whereClauses.push(`${col} = ?`)
        whereParams.push(val)
      } else if (op === 'neq') {
        whereClauses.push(`${col} != ?`)
        whereParams.push(val)
      } else if (op === 'gt') {
        whereClauses.push(`${col} > ?`)
        whereParams.push(val)
      } else if (op === 'gte') {
        whereClauses.push(`${col} >= ?`)
        whereParams.push(val)
      } else if (op === 'lt') {
        whereClauses.push(`${col} < ?`)
        whereParams.push(val)
      } else if (op === 'lte') {
        whereClauses.push(`${col} <= ?`)
        whereParams.push(val)
      } else if (op === 'like' || op === 'ilike') {
        whereClauses.push(`${col} LIKE ?`)
        whereParams.push(val)
      } else if (op === 'in') {
        if (Array.isArray(val) && val.length > 0) {
          const placeholders = val.map(() => '?').join(', ')
          whereClauses.push(`${col} IN (${placeholders})`)
          whereParams.push(...val)
        } else {
          // Empty IN() matches nothing (same as Supabase)
          whereClauses.push('1 = 0')
        }
      } else if (op === 'is') {
        if (val === null) {
          whereClauses.push(`${col} IS NULL`)
        } else {
          whereClauses.push(`${col} = ?`)
          whereParams.push(val)
        }
      } else {
        throw new Error(`Unsupported filter operator: ${op}`)
      }
    }
  }

  return { whereSql: whereClauses.length > 0 ? ` WHERE ${whereClauses.join(' AND ')}` : '', whereParams }
}

export async function onRequestPost(context) {
  const { request, env } = context
  const db = env.DB || env.textileops_db
  // Request-bound responder: echoes the allowlisted Origin for this caller.
  const jr = (d, s) => jsonResponse(d, s, request)

  if (!db) {
    return jr({ data: null, error: 'D1 Database binding (DB) not configured' }, 500)
  }

  let body
  try {
    body = await request.json()
  } catch (err) {
    return jr({ data: null, error: 'Invalid JSON body: ' + err.message }, 400)
  }

  // Auth: every request must carry a valid token, except narrow public scan reads,
  // the anon QR repair submission, and the anon QR spare-needle submission (inserts only).
  let auth = await verifyAuthToken(env, getBearerToken(request))
  if (auth) {
    auth = await resolveLiveAuthUser(db, auth)
    if (!auth || auth._inactive) {
      return jr({ data: null, error: 'Unauthorized: user not found or inactive' }, 401)
    }
  }
  let publicRead = false
  let publicTechRoster = false
  let publicRepairInsert = false
  let publicSpareInsert = false
  if (!auth) {
    publicRead = isPublicSerialRead(body)
    publicTechRoster = !publicRead && isPublicAppConfigRead(body)
    publicRepairInsert = !publicRead && !publicTechRoster && isPublicRepairInsertRequest(body)
    publicSpareInsert = !publicRead && !publicTechRoster && !publicRepairInsert && isPublicSpareInsertRequest(body)
    if (!publicRead && !publicTechRoster && !publicRepairInsert && !publicSpareInsert) {
      return jr({ data: null, error: 'Unauthorized: missing or invalid token' }, 401)
    }
    if (publicRepairInsert) {
      const limited = await enforcePublicRepairRateLimit({ context, request, env, db })
      if (limited) return limited
    }
    if (publicSpareInsert) {
      const limited = await enforcePublicSpareRateLimit({ context, request, env, db })
      if (limited) return limited
    }
  }

  if (publicRepairInsert) {
    const validation = validatePublicRepairInsert(body.data)
    if (!validation.ok) return jr({ data: null, error: validation.error }, 400)
    validation.value.request_no = await generatePublicRequestNo(db)
    body.data = validation.value
  }

  if (publicSpareInsert) {
    const validation = validatePublicSpareInsert(body.data)
    if (!validation.ok) return jr({ data: null, error: validation.error }, 400)
    const requestNo = await generatePublicSpareRequestNo(db)
    if (!requestNo) return jr({ data: null, error: 'ระบบสร้างเลขที่ใบเบิกไม่สำเร็จ กรุณาลองใหม่' }, 409)
    body.data = buildPublicSpareInsertPayload(validation.value, requestNo)
  }

  const { table, action = 'select', select = '*', filters = [], order, limit, offset, data, onConflict } = body
  if (action !== undefined && typeof action !== 'string') {
    return jr({ data: null, error: 'Unsupported action' }, 400)
  }
  const normAction = String(action || 'select').trim().toLowerCase()

  try {
    if (!table) {
      return jr({ data: null, error: 'Table name is required' }, 400)
    }
    assertIdent(table, 'table name')
    const normTable = String(table).toLowerCase()
    if (BLOCKED_TABLES.has(normTable)) {
      return jr({ data: null, error: 'Table not accessible' }, 403)
    }

    if (normTable === 'users' && auth?.role === 'admin' && await wouldRemoveLastActiveAdmin(db, normAction, data, filters, onConflict)) {
      return jr({ data: null, error: 'ต้องมีผู้ดูแลระบบที่ใช้งานอยู่อย่างน้อย 1 คน' }, 409)
    }

    // Audit rows are append-only through the dedicated audit endpoint. The
    // generic API must not let even an admin rewrite or erase the trail.
    if (normTable === 'auditlogs' && ['insert', 'update', 'delete', 'upsert'].includes(normAction)) {
      return jr({ data: null, error: 'ไม่อนุญาต: บันทึกระบบเป็นแบบ append-only' }, 403)
    }

    // Defense-in-depth: บล็อกคำสั่งแก้ไข/ลบ/เพิ่ม สำหรับบทบาท viewer
    if (auth?.role === 'viewer' && ['insert', 'update', 'delete', 'upsert'].includes(normAction)) {
      return jr({
        data: null,
        error: 'ไม่อนุญาต: บัญชีผู้ใช้นี้มีสิทธิ์ดูข้อมูลเท่านั้น (View Only) ไม่สามารถ เพิ่ม แก้ไข หรือลบข้อมูลได้',
      }, 403)
    }

    // Secret guard: non-admin may not write users table or secret appconfig keys.
    // Public inserts were already restricted to one table + insert (see auth gate above).
    if (!publicRepairInsert && !publicSpareInsert && ['insert', 'update', 'delete', 'upsert'].includes(normAction)) {
      if (!canWriteTable(auth?.role, normTable, normAction, data, filters, auth?.permissions)) {
        return jr({
          data: null,
          error: 'ไม่อนุญาต: บัญชีนี้จัดการข้อมูลส่วนนี้ไม่ได้ (ต้องเป็นผู้ดูแลระบบ)',
        }, 403)
      }
    }

    const { whereSql, whereParams } = buildWhere(filters)

    // Secondary target-row guard for appconfigs: prevents non-admins from bypassing
    // canWriteTable via id/like filters on update/delete or conflicting id on upsert.
    if (auth?.role !== 'admin' && normTable === 'appconfigs') {
      if ((normAction === 'update' || normAction === 'delete') && whereSql) {
        const incomingKeyField = normAction === 'update' ? getFieldCaseInsensitive(data, 'key') : { has: false }
        if (normAction === 'update' && incomingKeyField.has) {
          const incomingKey = String(incomingKeyField.value ?? '').trim()
          if (!incomingKey || !canWriteTable(auth.role, 'appconfigs', normAction, { key: incomingKey }, [], auth.permissions)) {
            return jr({
              data: null,
              error: 'ไม่อนุญาต: บัญชีนี้ไม่มีสิทธิ์แก้ไขการตั้งค่าส่วนนี้',
            }, 403)
          }
        }
        // A technicians write is recognisable from its payload/filters even when
        // the guard read below fails; that read is the only PII source, so it
        // must fail closed instead of skipping the merge.
        const techniciansWrite = normAction === 'update' && isPossibleTechnicianWrite(data, filters)
        try {
          const checkRes = await db.prepare(`SELECT "key", "value" FROM "appconfigs"${whereSql}`).bind(...whereParams).all()
          const matchedConfigRows = Array.isArray(checkRes?.results) ? checkRes.results : []
          if (
            normAction === 'update'
            && matchedConfigRows.length > 1
            && matchedConfigRows.some((r) => {
              const key = getRecordAppConfigKey(r)
              return isSettingsManagedSecretConfigKey(key) || isAdminOnlySecretConfigKey(key)
            })
          ) {
            return jr(
              { data: null, error: 'ไม่อนุญาต: แก้ไขการตั้งค่าลับหลายรายการพร้อมกันไม่ได้ กรุณาแยกบันทึกทีละรายการ' },
              409
            )
          }
          if (matchedConfigRows.some((r) => isAdminOnlySecretConfigKey(getRecordAppConfigKey(r)))) {
            return jr({
              data: null,
              error: 'ไม่อนุญาต: บัญชีนี้จัดการข้อมูลส่วนนี้ไม่ได้ (ต้องเป็นผู้ดูแลระบบ)',
            }, 403)
          }
          for (const matchedRow of matchedConfigRows) {
            const matchedKey = getRecordAppConfigKey(matchedRow)
            if (!matchedKey) continue
            if (!canWriteTable(auth.role, 'appconfigs', normAction, { key: matchedKey }, [], auth.permissions)) {
              return jr({
                data: null,
                error: 'ไม่อนุญาต: บัญชีนี้ไม่มีสิทธิ์แก้ไขการตั้งค่าส่วนนี้',
              }, 403)
            }
            if (
              normAction === 'update'
              && incomingKeyField.has
              && String(incomingKeyField.value ?? '').trim() !== String(matchedKey).trim()
            ) {
              return jr({
                data: null,
                error: 'ไม่อนุญาต: ไม่สามารถเปลี่ยน key ของการตั้งค่าได้',
              }, 403)
            }
          }
          // A non-admin writes back the PII-redacted technicians value it read.
          // Merge the stored PII for retained technicians so the write cannot wipe it.
          const valueField = getFieldCaseInsensitive(data, 'value')
          if (normAction === 'update' && valueField.has) {
            const technicianRow = matchedConfigRows.find((r) => isTechniciansConfigKey(getRecordAppConfigKey(r)))
            if (technicianRow) {
              if (!isProtectedAppConfigPayloadValid('technicians', valueField.value)) {
                return jr({ data: null, error: 'Invalid technician registry payload' }, 400)
              }
              const storedValue = getFieldCaseInsensitive(technicianRow, 'value').value
              if (hasTechnicianRename(valueField.value, storedValue)) {
                return jr({ data: null, error: NON_ADMIN_TECHNICIAN_RENAME_ERROR }, 403)
              }
              const mergedValue = mergeTechnicianPiiValue(valueField.value, storedValue)
              if (isEmptyRegistryWrite(mergedValue)) {
                return jr({ data: null, error: EMPTY_TECHNICIAN_REGISTRY_ERROR }, 409)
              }
              data[valueField.key] = mergedValue
            }
            const secretRow = matchedConfigRows.find((r) => isSettingsManagedSecretConfigKey(getRecordAppConfigKey(r)))
            if (secretRow) {
              const secretKey = getRecordAppConfigKey(secretRow)
              if (!isProtectedAppConfigPayloadValid(secretKey, valueField.value)) {
                return jr({ data: null, error: 'Invalid app config payload' }, 400)
              }
              const storedValue = getFieldCaseInsensitive(secretRow, 'value').value
              const mergedValue = mergeSecretAppConfigValue(
                secretKey,
                valueField.value,
                storedValue
              )
              data[valueField.key] = preserveNonAdminConfigSecurityFields(secretKey, mergedValue, storedValue)
            }
          }
        } catch {
          return jr({
            data: null,
            error: techniciansWrite ? TECHNICIAN_READ_FAILED_ERROR : APP_CONFIG_READ_FAILED_ERROR,
          }, 503)
        }
      } else if (normAction === 'upsert') {
        const conflictCol = assertIdent(onConflict || 'id', 'conflict column')
        const records = Array.isArray(data) ? data : [data]
        for (const rec of records) {
          const recKey = getRecordAppConfigKey(rec)
          if (rec && isAdminOnlySecretConfigKey(recKey)) {
            return jr({
              data: null,
              error: 'ไม่อนุญาต: บัญชีนี้จัดการข้อมูลส่วนนี้ไม่ได้ (ต้องเป็นผู้ดูแลระบบ)',
            }, 403)
          }
          if (recKey && !canWriteTable(auth.role, 'appconfigs', normAction, { key: recKey }, [], auth.permissions)) {
            return jr({
              data: null,
              error: 'ไม่อนุญาต: บัญชีนี้ไม่มีสิทธิ์แก้ไขการตั้งค่าส่วนนี้',
            }, 403)
          }
          // The deployed client saves technicians through upsert, so the same
          // merge (and empty-registry guard) must also protect this branch.
          const techniciansWrite = isTechniciansConfigKey(recKey)
          const conflictField = getFieldCaseInsensitive(rec, conflictCol)
          const conflictVal = conflictField.has ? conflictField.value : undefined
          if (conflictVal === undefined || conflictVal === null || conflictVal === '') continue
          let existing
          try {
            existing = await db.prepare(`SELECT "key", "value" FROM "appconfigs" WHERE "${conflictCol}" = ? LIMIT 1`).bind(conflictVal).first()
          } catch {
            return jr({
              data: null,
              error: techniciansWrite ? TECHNICIAN_READ_FAILED_ERROR : APP_CONFIG_READ_FAILED_ERROR,
            }, 503)
          }
          if (existing && isAdminOnlySecretConfigKey(getRecordAppConfigKey(existing))) {
            return jr({
              data: null,
              error: 'ไม่อนุญาต: บัญชีนี้จัดการข้อมูลส่วนนี้ไม่ได้ (ต้องเป็นผู้ดูแลระบบ)',
            }, 403)
          }
          if (existing) {
            const existingKey = getRecordAppConfigKey(existing)
            if (existingKey && !canWriteTable(auth.role, 'appconfigs', normAction, { key: existingKey }, [], auth.permissions)) {
              return jr({
                data: null,
                error: 'ไม่อนุญาต: บัญชีนี้ไม่มีสิทธิ์แก้ไขการตั้งค่าส่วนนี้',
              }, 403)
            }
            if (recKey && existingKey && String(recKey).trim() !== String(existingKey).trim()) {
              return jr({
                data: null,
                error: 'ไม่อนุญาต: ไม่สามารถเปลี่ยน key ของการตั้งค่าได้',
              }, 403)
            }
          }
          // An absent row means the upsert inserts: there is no stored PII in
          // `appconfigs` to lose, but the legacy roster may still hold it.
          if (!existing) {
            if (isSettingsManagedSecretConfigKey(recKey)) {
              const valueField = getFieldCaseInsensitive(rec, 'value')
              if (valueField.has) {
                if (!isProtectedAppConfigPayloadValid(recKey, valueField.value)) {
                  return jr({ data: null, error: 'Invalid app config payload' }, 400)
                }
                rec[valueField.key] = preserveNonAdminConfigSecurityFields(recKey, valueField.value, null)
              }
              continue
            }
            if (!techniciansWrite) continue
            const legacyValueField = getFieldCaseInsensitive(rec, 'value')
            if (!legacyValueField.has) continue
            if (!isProtectedAppConfigPayloadValid('technicians', legacyValueField.value)) {
              return jr({ data: null, error: 'Invalid technician registry payload' }, 400)
            }
            const legacyMerge = await mergeLegacyTechnicianPiiForWrite(db, legacyValueField.value)
            if (!legacyMerge.ok) {
              return jr({ data: null, error: legacyMerge.error }, legacyMerge.status)
            }
            rec[legacyValueField.key] = legacyMerge.value
            continue
          }
          const existingKey = getRecordAppConfigKey(existing)
          if (isSettingsManagedSecretConfigKey(existingKey)) {
            const valueField = getFieldCaseInsensitive(rec, 'value')
            if (valueField.has) {
              if (!isProtectedAppConfigPayloadValid(existingKey, valueField.value)) {
                return jr({ data: null, error: 'Invalid app config payload' }, 400)
              }
              const storedValue = getFieldCaseInsensitive(existing, 'value').value
              const mergedValue = mergeSecretAppConfigValue(existingKey, valueField.value, storedValue)
              rec[valueField.key] = preserveNonAdminConfigSecurityFields(existingKey, mergedValue, storedValue)
            }
            continue
          }
          if (!techniciansWrite && !isTechniciansConfigKey(existingKey)) continue
          const valueField = getFieldCaseInsensitive(rec, 'value')
          if (!valueField.has) continue
          if (!isProtectedAppConfigPayloadValid('technicians', valueField.value)) {
            return jr({ data: null, error: 'Invalid technician registry payload' }, 400)
          }
          const storedValue = getFieldCaseInsensitive(existing, 'value').value
          if (hasTechnicianRename(valueField.value, storedValue)) {
            return jr({ data: null, error: NON_ADMIN_TECHNICIAN_RENAME_ERROR }, 403)
          }
          const mergedValue = mergeTechnicianPiiValue(valueField.value, storedValue)
          if (isEmptyRegistryWrite(mergedValue)) {
            return jr({ data: null, error: EMPTY_TECHNICIAN_REGISTRY_ERROR }, 409)
          }
          rec[valueField.key] = mergedValue
        }
      } else if (normAction === 'insert') {
        const records = Array.isArray(data) ? data : [data]
        for (const rec of records) {
          const recKey = getRecordAppConfigKey(rec)
          if (recKey && !canWriteTable(auth.role, 'appconfigs', normAction, { key: recKey }, [], auth.permissions)) {
            return jr({
              data: null,
              error: 'ไม่อนุญาต: บัญชีนี้ไม่มีสิทธิ์แก้ไขการตั้งค่าส่วนนี้',
            }, 403)
          }
          if (!rec || typeof rec !== 'object') continue
          if (isSettingsManagedSecretConfigKey(recKey)) {
            const valueField = getFieldCaseInsensitive(rec, 'value')
            if (valueField.has) {
              if (!isProtectedAppConfigPayloadValid(recKey, valueField.value)) {
                return jr({ data: null, error: 'Invalid app config payload' }, 400)
              }
              rec[valueField.key] = preserveNonAdminConfigSecurityFields(recKey, valueField.value, null)
            }
            continue
          }
          // The documented migration path: no `appconfigs` row yet, so the legacy
          // roster is the only full-PII source and the incoming value is redacted.
          if (!isTechniciansConfigKey(recKey)) continue
          const valueField = getFieldCaseInsensitive(rec, 'value')
          if (!valueField.has) continue
          if (!isProtectedAppConfigPayloadValid('technicians', valueField.value)) {
            return jr({ data: null, error: 'Invalid technician registry payload' }, 400)
          }
          const legacyMerge = await mergeLegacyTechnicianPiiForWrite(db, valueField.value)
          if (!legacyMerge.ok) {
            return jr({ data: null, error: legacyMerge.error }, legacyMerge.status)
          }
          rec[valueField.key] = legacyMerge.value
        }
      }
    }

    // A3: Server-side role and assignment guard for repair_requests writes.
    // Preserves technician self-completion of assigned jobs, EASY self-assign
    // inserts, and admin/supervisor (plus legacy aliases) approval workflows.
    const PRIVILEGED_REPAIR_ROLES = new Set([
      'admin',
      'supervisor',
      'head_tech',
      'lead_tech',
      'หัวหน้าช่าง',
      'หัวหน้างาน',
      'manager',
    ])
    const isPrivilegedRepairActor = (userAuth) => {
      const actorRole = String(userAuth?.role || '').trim().toLowerCase()
      return PRIVILEGED_REPAIR_ROLES.has(actorRole)
    }

    if (
      normTable === 'repair_requests'
      && normAction === 'insert'
      && !publicRepairInsert
      && !isPrivilegedRepairActor(auth)
    ) {
      const REPAIR_PENDING_STATUSES = new Set(['PENDING', 'รออนุมัติ', 'รอแก้ไข'])
      const REPAIR_EASY_AUTO_APPROVE_STATUSES = new Set(['APPROVED', 'อนุมัติแล้ว', 'IN_PROGRESS', 'WAITING_TECH'])
      const REPAIR_INSERT_PRIVILEGED_FIELDS = ['approved_by', 'approved_at', 'approval_notes', 'completed_at']
      const insertRecords = Array.isArray(data) ? data : (data ? [data] : [])
      for (const rec of insertRecords) {
        if (!rec || typeof rec !== 'object') continue
        const typeVal = String(getFieldCaseInsensitive(rec, 'repair_type').value ?? '').trim().toUpperCase()
        const isEasy = typeVal === 'EASY'
        const statusVal = String(getFieldCaseInsensitive(rec, 'status').value ?? '').trim()
        const statusUpper = statusVal.toUpperCase()
        const isPending = !statusVal || REPAIR_PENDING_STATUSES.has(statusUpper) || REPAIR_PENDING_STATUSES.has(statusVal)
        const isEasyAllowed = REPAIR_EASY_AUTO_APPROVE_STATUSES.has(statusUpper) || REPAIR_EASY_AUTO_APPROVE_STATUSES.has(statusVal)
        if (!isPending && !(isEasy && isEasyAllowed)) {
          return jr({ data: null, error: 'ไม่อนุญาต: เฉพาะหัวหน้างานหรือผู้ดูแลระบบเท่านั้นที่สร้างใบแจ้งซ่อมในสถานะนี้ได้' }, 403)
        }
        const completedAtVal = String(getFieldCaseInsensitive(rec, 'completed_at').value ?? '').trim()
        if (completedAtVal) {
          return jr({ data: null, error: 'ไม่อนุญาต: ไม่สามารถระบุเวลาปิดงานขณะสร้างใบแจ้งซ่อมได้' }, 403)
        }
        if (!isEasy) {
          const techVal = String(getFieldCaseInsensitive(rec, 'technician_name').value ?? '').trim()
          if (techVal) {
            return jr({ data: null, error: 'ไม่อนุญาต: เฉพาะหัวหน้างานหรือผู้ดูแลระบบเท่านั้นที่มอบหมายช่างขณะสร้างงานซ่อมได้' }, 403)
          }
          for (const field of REPAIR_INSERT_PRIVILEGED_FIELDS) {
            const f = getFieldCaseInsensitive(rec, field)
            if (f.has && String(f.value ?? '').trim() !== '') {
              return jr({ data: null, error: 'ไม่อนุญาต: เฉพาะหัวหน้างานหรือผู้ดูแลระบบเท่านั้นที่ระบุข้อมูลการอนุมัติได้' }, 403)
            }
          }
        } else {
          // C9: non-privileged EASY auto-approve inserts may only carry the standard
          // client marker for approved_by and cannot forge approval_notes.
          const ALLOWED_EASY_APPROVED_BY = new Set(['งานง่าย (ไม่ต้องรออนุมัติ)', 'ผู้แจ้งซ่อม (งานง่าย)'])
          const approvedByVal = String(getFieldCaseInsensitive(rec, 'approved_by').value ?? '').trim()
          if (approvedByVal && !ALLOWED_EASY_APPROVED_BY.has(approvedByVal)) {
            return jr({ data: null, error: 'ไม่อนุญาต: เฉพาะหัวหน้างานหรือผู้ดูแลระบบเท่านั้นที่ระบุชื่อผู้อนุมัติเองได้' }, 403)
          }
          const ALLOWED_EASY_APPROVAL_NOTES = new Set(['งานทั่วไป/งานง่าย (เลือกช่างตรง)'])
          const approvalNotesVal = String(getFieldCaseInsensitive(rec, 'approval_notes').value ?? '').trim()
          if (approvalNotesVal && !ALLOWED_EASY_APPROVAL_NOTES.has(approvalNotesVal)) {
            return jr({ data: null, error: 'ไม่อนุญาต: เฉพาะหัวหน้างานหรือผู้ดูแลระบบเท่านั้นที่ระบุหมายเหตุการอนุมัติได้' }, 403)
          }
          // C10: server owns approved_at on non-privileged EASY inserts so callers
          // cannot forge backdated approval timestamps or distort SLA metrics.
          const approvedAtField = getFieldCaseInsensitive(rec, 'approved_at')
          if (approvedAtField.has && String(approvedAtField.value ?? '').trim() !== '') {
            rec[approvedAtField.key] = new Date().toISOString()
          }
        }
      }
    }

    if (
      normTable === 'repair_requests'
      && normAction === 'update'
      && data
      && typeof data === 'object'
      && !Array.isArray(data)
    ) {
      const isPrivilegedActor = isPrivilegedRepairActor(auth)
      if (!isPrivilegedActor) {
        const REPAIR_PRIVILEGED_STATUSES = new Set([
          'APPROVED', 'อนุมัติแล้ว',
          'REJECTED', 'ไม่อนุมัติ',
          'CANCELLED', 'ยกเลิก',
        ])
        const REPAIR_PENDING_STATUSES = new Set(['PENDING', 'รออนุมัติ', 'รอแก้ไข'])
        const REPAIR_COMPLETED_STATUSES = new Set([
          'COMPLETED', 'เสร็จสิ้น', 'ซ่อมเสร็จ', 'แก้ไขสำเร็จ',
        ])
        const REPAIR_FINISHED_STATUSES = new Set([
          'COMPLETED', 'เสร็จสิ้น', 'ซ่อมเสร็จ', 'แก้ไขสำเร็จ',
          'CANCELLED', 'ยกเลิก',
          'REJECTED', 'ไม่อนุมัติ',
        ])
        const REPAIR_PRIVILEGED_FIELDS = new Set(['approved_by', 'approved_at', 'approval_notes'])
        const normalizeStatusToken = (val) => {
          const raw = String(val ?? '').trim()
          return raw ? { raw, upper: raw.toUpperCase() } : null
        }
        const isStatusIn = (val, set) => {
          const tok = normalizeStatusToken(val)
          return Boolean(tok && (set.has(tok.upper) || set.has(tok.raw)))
        }

        const privilegedFieldKeys = Object.keys(data).filter((k) => REPAIR_PRIVILEGED_FIELDS.has(String(k).toLowerCase()))
        const normalizeApprovalVal = (val) => String(val ?? '').trim()
        const hasNonEmptyPrivilegedField = privilegedFieldKeys.some((k) => normalizeApprovalVal(data[k]) !== '')
        if (privilegedFieldKeys.length > 0 && !whereSql && hasNonEmptyPrivilegedField) {
          return jr({ data: null, error: 'ไม่อนุญาต: เฉพาะหัวหน้างานหรือผู้ดูแลระบบเท่านั้นที่แก้ไขข้อมูลการอนุมัติได้' }, 403)
        }

        const techNameField = getFieldCaseInsensitive(data, 'technician_name')
        const statusField = getFieldCaseInsensitive(data, 'status')
        const completedAtField = getFieldCaseInsensitive(data, 'completed_at')
        if (statusField.has && isStatusIn(statusField.value, REPAIR_PRIVILEGED_STATUSES)) {
          return jr({ data: null, error: 'ไม่อนุญาต: เฉพาะหัวหน้างานหรือผู้ดูแลระบบเท่านั้นที่อนุมัติ ปฏิเสธ ยกเลิก หรือเปิดงานซ้ำได้' }, 403)
        }

        const wantsComplete = (statusField.has && isStatusIn(statusField.value, REPAIR_COMPLETED_STATUSES))
          || (completedAtField.has && Boolean(String(completedAtField.value ?? '').trim()))
        const wantsStatusChange = statusField.has && String(statusField.value ?? '').trim() !== ''
        const wantsTechChange = techNameField.has

        if ((wantsComplete || wantsStatusChange || wantsTechChange || privilegedFieldKeys.length > 0) && whereSql) {
          let liveRepairRows = []
          try {
            const liveRes = await db.prepare(`SELECT "id", "status", "technician_name", "approved_by", "approved_at", "approval_notes" FROM "repair_requests"${whereSql}`).bind(...whereParams).all()
            liveRepairRows = Array.isArray(liveRes?.results) ? liveRes.results : []
          } catch {
            return jr({ data: null, error: 'ไม่สามารถตรวจสอบสถานะใบแจ้งซ่อมล่าสุดได้ กรุณาลองใหม่อีกครั้ง' }, 503)
          }

          // A3 round8/round9: only reject privileged approval fields when the value actually
          // changes from the live row. datetime-local inputs truncate approved_at to minute
          // precision, so compare approved_at at UTC minute resolution and keep the live value.
          const isSameApprovalTimestamp = (a, b) => {
            const msA = Date.parse(a)
            const msB = Date.parse(b)
            if (Number.isNaN(msA) || Number.isNaN(msB)) return false
            return Math.floor(msA / 60000) === Math.floor(msB / 60000)
          }
          if (privilegedFieldKeys.length > 0) {
            for (const row of liveRepairRows) {
              for (const k of privilegedFieldKeys) {
                const liveField = getFieldCaseInsensitive(row, k)
                const nextNorm = normalizeApprovalVal(data[k])
                const liveNorm = normalizeApprovalVal(liveField.value)
                if (nextNorm === liveNorm) continue
                if (
                  String(k).toLowerCase() === 'approved_at'
                  && nextNorm
                  && liveNorm
                  && isSameApprovalTimestamp(nextNorm, liveNorm)
                ) {
                  // Preserve exact live seconds/ms so a non-admin edit never truncates DB history.
                  data[k] = liveField.value
                  continue
                }
                return jr({ data: null, error: 'ไม่อนุญาต: เฉพาะหัวหน้างานหรือผู้ดูแลระบบเท่านั้นที่แก้ไขข้อมูลการอนุมัติได้' }, 403)
              }
            }
          }

          if (wantsTechChange) {
            const nextTechNorm = String(techNameField.value ?? '').trim().toLowerCase()
            for (const row of liveRepairRows) {
              const liveTechNorm = String(row?.technician_name ?? '').trim().toLowerCase()
              if (nextTechNorm !== liveTechNorm) {
                return jr({ data: null, error: 'ไม่อนุญาต: เฉพาะหัวหน้างานหรือผู้ดูแลระบบเท่านั้นที่มอบหมายหรือเปลี่ยนช่างผู้รับผิดชอบได้' }, 403)
              }
            }
          }

          const actorNames = new Set(
            [auth?.full_name, auth?.username, auth?.name]
              .map((v) => String(v ?? '').trim().toLowerCase())
              .filter(Boolean)
          )
          // B13: real JWT tokens carry { uid, username, role, ver } without full_name.
          // Resolve live username/full_name from users so assigned technicians can
          // complete jobs matched by their Thai display name.
          if (wantsComplete && auth?.uid && db?.prepare) {
            let actorLineId = String(auth?.line_user_id ?? '').trim()
            try {
              const userRow = await db.prepare('SELECT username, full_name, line_user_id FROM users WHERE id = ?').bind(auth.uid).first()
              if (userRow?.full_name) actorNames.add(String(userRow.full_name).trim().toLowerCase())
              if (userRow?.username) actorNames.add(String(userRow.username).trim().toLowerCase())
              if (!actorLineId && userRow?.line_user_id) actorLineId = String(userRow.line_user_id).trim()
            } catch {
              // Fall back to token fields if the user lookup is unavailable.
            }
            // C6: also match registered technician display names linked via User_ID or Line_ID.
            try {
              const techCfgRow = await db.prepare('SELECT value FROM appconfigs WHERE key = ?').bind('technicians').first()
              const rawTechs = techCfgRow?.value
              const parsedTechs = typeof rawTechs === 'string' ? JSON.parse(rawTechs) : rawTechs
              if (Array.isArray(parsedTechs)) {
                const uidStr = String(auth.uid).trim()
                for (const entry of parsedTechs) {
                  const linkedUid = String(entry?.User_ID ?? entry?.user_id ?? '').trim()
                  const linkedLineId = String(entry?.Line_ID ?? entry?.line_id ?? '').trim()
                  const matchesUid = Boolean(linkedUid && linkedUid === uidStr)
                  const matchesLine = Boolean(actorLineId && linkedLineId && linkedLineId === actorLineId)
                  if (matchesUid || matchesLine) {
                    const regName = String(entry?.Name ?? entry?.name ?? '').trim().toLowerCase()
                    if (regName) actorNames.add(regName)
                  }
                }
              }
            } catch {
              // Registry lookup is optional fallback; fail closed via existing check.
            }
          }
          for (const row of liveRepairRows) {
            if (isStatusIn(row?.status, REPAIR_FINISHED_STATUSES)) {
              return jr({ data: null, error: 'ไม่อนุญาต: ใบแจ้งซ่อมนี้ปิดงานแล้ว เฉพาะหัวหน้างานหรือผู้ดูแลระบบเท่านั้นที่แก้ไขสถานะได้' }, 403)
            }
            const wantsPendingTarget = statusField.has && isStatusIn(statusField.value, REPAIR_PENDING_STATUSES)
            const liveIsPending = isStatusIn(row?.status, REPAIR_PENDING_STATUSES)
            if (wantsPendingTarget && !liveIsPending) {
              return jr({ data: null, error: 'ไม่อนุญาต: เฉพาะหัวหน้างานหรือผู้ดูแลระบบเท่านั้นที่อนุมัติ ปฏิเสธ ยกเลิก หรือเปิดงานซ้ำได้' }, 403)
            }
            if (wantsStatusChange && liveIsPending && !wantsPendingTarget) {
              return jr({ data: null, error: 'ไม่อนุญาต: เฉพาะหัวหน้างานหรือผู้ดูแลระบบเท่านั้นที่เปลี่ยนสถานะใบแจ้งซ่อมที่รออนุมัติได้' }, 403)
            }
            if (wantsComplete) {
              const assignedTokens = String(row?.technician_name ?? '')
                .split(/[,/&]+/)
                .map((s) => s.trim().toLowerCase())
                .filter(Boolean)
              const isAssigned = assignedTokens.some((name) => actorNames.has(name))
              if (!isAssigned) {
                return jr({ data: null, error: 'ไม่อนุญาต: เฉพาะช่างผู้รับผิดชอบใบงานนี้ หัวหน้างาน หรือผู้ดูแลระบบเท่านั้นที่ปิดงานได้' }, 403)
              }
            }
          }
        }
      }
    }

    const TABLE_MODULE_MAP = {
      machines: { code: 'MACHINE', label: 'เครื่องจักร' },
      cylinders: { code: 'CYLINDER', label: 'กระบอก' },
      workorders: { code: 'WORKORDER', label: 'ใบสั่งงาน' },
      pmplans: { code: 'PM', label: 'แผน PM' },
      spareparts: { code: 'SPARE_PART', label: 'อะไหล่' },
      purchaseorders: { code: 'PURCHASING', label: 'จัดซื้อ' },
      stocktransactions: { code: 'STOCK', label: 'เคลื่อนไหวสต็อก' },
      needlesets: { code: 'NEEDLE_STOCK', label: 'สต็อกเข็ม' },
      needlelogs: { code: 'NEEDLE_STOCK', label: 'บันทึกสต็อกเข็ม' },
      spareneedlerequests: { code: 'NEEDLE_STOCK', label: 'คำขอเบิกเข็มสำรอง' },
      centerchecks: { code: 'PM_CENTER', label: 'เช็คศูนย์กระบอก' },
      needleconditionchecks: { code: 'PM_NEEDLE', label: 'เช็คสภาพเข็ม' },
      users: { code: 'USER', label: 'ผู้ใช้งาน' },
      appconfigs: { code: 'SYSTEM', label: 'ตั้งค่าระบบ' },
      designboms: { code: 'DESIGN_BOM', label: 'Design/BOM' },
    }

    // Helper: Log mutation to auditlogs table
    async function logAuditEvent(act, recId, fieldName, oldValue, newValue, customComment) {
      if (normTable === 'auditlogs' || normTable === '_d1_change_log') return
      if (normTable === 'appconfigs' && SESSION_CONFIG_KEY_RE.test(String(recId || ''))) return

      const modInfo = TABLE_MODULE_MAP[normTable] || { code: normTable.toUpperCase(), label: table }
      const auditId = crypto.randomUUID ? crypto.randomUUID() : (Math.random().toString(36).slice(2) + Date.now())
      const actor = auth?.username || auth?.user || auth?.uid || (publicRepairInsert ? 'ผู้แจ้งซ่อม (ไม่ระบุตัวตน)' : publicSpareInsert ? 'ผู้ขอเบิกเข็ม (ไม่ระบุตัวตน)' : 'ผู้ใช้ระบบ')

      let comment = customComment
      if (!comment) {
        if (act === 'CREATE') {
          comment = `สร้างข้อมูลใหม่ใน ${modInfo.label} (รหัส: ${recId || '—'})`
        } else if (act === 'UPDATE') {
          const fieldDesc = fieldName ? ` (${fieldName})` : ''
          comment = `แก้ไขข้อมูลใน ${modInfo.label}${fieldDesc} (รหัส: ${recId || '—'})`
        } else if (act === 'DELETE') {
          comment = `ลบข้อมูลใน ${modInfo.label} (รหัส: ${recId || '—'})`
        }
      }

      // Never persist credential material to the audit trail:
      // password hashes would otherwise leak to anyone with logs view.
      // Appconfigs values may embed API secrets — keep field names only.
      let auditOld = oldValue
      let auditNew = newValue
      if (normTable === 'users') {
        if (auditOld && typeof auditOld === 'object') auditOld = stripUserAuditPiiFields(stripHashFields(auditOld))
        if (auditNew && typeof auditNew === 'object') auditNew = stripUserAuditPiiFields(stripHashFields(auditNew))
      } else if (normTable === 'appconfigs') {
        if (auditOld != null) auditOld = '[redacted config value]'
        if (auditNew != null) auditNew = '[redacted config value]'
      } else if (normTable === 'workorders' && (
        String(recId || '').toUpperCase() === SYS_TECHNICIANS_WO_ID
        || isTechnicianRegistryAuditPayload(recId, auditOld)
        || isTechnicianRegistryAuditPayload(recId, auditNew)
      )) {
        const redactCommentObj = (obj) => {
          if (!obj || typeof obj !== 'object') return obj
          const cField = getFieldCaseInsensitive(obj, 'Comment')
          if (!cField.has) return obj
          const cKey = Object.keys(obj).find((k) => String(k).toLowerCase() === 'comment')
          return { ...obj, [cKey]: redactTechnicianValueForRole('viewer', cField.value) }
        }
        auditOld = redactCommentObj(auditOld)
        auditNew = redactCommentObj(auditNew)
      }
      const oldStr = auditOld != null ? (typeof auditOld === 'object' ? JSON.stringify(auditOld) : String(auditOld)) : null
      const newStr = auditNew != null ? (typeof auditNew === 'object' ? JSON.stringify(auditNew) : String(auditNew)) : null

      try {
        await db.prepare(
          'INSERT INTO auditlogs (id, Module, ActionType, RecordID, FieldName, OldValue, NewValue, User, Comment, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime(\'now\'))'
        ).bind(
          auditId,
          modInfo.code,
          act,
          String(recId || ''),
          fieldName || null,
          oldStr,
          newStr,
          actor,
          comment
        ).run()
      } catch (err) {
        console.warn('AuditLog write warning:', err?.message)
      }
    }

    // Helper: Log mutation to _d1_change_log for Realtime SSE streaming
    async function logRealtimeEvent(act, recId, recordData) {
      try {
        // Broadcast reaches every authenticated role — strip secrets first.
        const safe = sanitizeRowForRole(table, recordData, 'viewer')
        const payloadData = safe === null ? { id: recId } : safe
        const payloadStr = typeof payloadData === 'object' ? JSON.stringify(payloadData) : String(payloadData || '')
        await db.prepare(
          'INSERT INTO _d1_change_log (table_name, action, record_id, data, created_at) VALUES (?, ?, ?, ?, datetime(\'now\'))'
        ).bind(table, act.toUpperCase(), String(recId || ''), payloadStr).run()

        // Probabilistic prune: keep ephemeral change log at ~48 hours to preserve table size & quota
        if (Math.random() < 0.05) {
          await db.prepare("DELETE FROM _d1_change_log WHERE created_at < datetime('now', '-48 hours')").run()
        }
      } catch (logErr) {
        console.warn('Change log write failed:', logErr.message)
      }
    }

    // A) SELECT
    if (normAction === 'select') {
      // SELECT hides credential/secret columns in the response, but filtering
      // or ordering by them would still leak the value through row counts or
      // LIMIT/offset. Admins keep full access (user-management screen).
      if (auth?.role !== 'admin') {
        const restrictedFilter = Array.isArray(filters) &&
          filters.some((f) => isRestrictedQueryColumn(normTable, f?.column))
        if (restrictedFilter || isRestrictedQueryColumn(normTable, order?.column)) {
          return jr({ data: null, error: 'Forbidden: restricted filter column in select query' }, 403)
        }
      }
      const effectiveRole = auth?.role || 'viewer'
      const rawCols = buildSelectColumns(select)
      const needsAppConfigKeyInjection =
        normTable === 'appconfigs' &&
        effectiveRole !== 'admin' &&
        rawCols !== '*' &&
        !selectIncludesColumn(select, 'key')
      // A projected workorders read may omit WO_ID, which is the only way to
      // recognise the SYS_TECHNICIANS row — without it sanitizeRowForRole
      // cannot redact, and `select('Comment')` leaks the raw PII roster.
      const needsWorkOrderIdInjection =
        normTable === 'workorders' &&
        effectiveRole !== 'admin' &&
        rawCols !== '*' &&
        !selectIncludesColumn(select, 'wo_id')
      const cols = needsAppConfigKeyInjection
        ? `"key", ${rawCols}`
        : needsWorkOrderIdInjection
          ? `"WO_ID", ${rawCols}`
          : rawCols
      let query = `SELECT ${cols} FROM "${table}"${whereSql}`
      if (order && order.column) {
        query += ` ORDER BY ${quoteIdent(order.column, 'order column')} ${order.ascending === false ? 'DESC' : 'ASC'}`
      }
      // Public scan reads are capped server-side: exact serials match ≤1 row,
      // suffix LIKE matches a handful at most — never a table dump.
      const effectiveLimit =
        publicRead
          ? (typeof limit === 'number' && Number.isFinite(limit)
              ? Math.max(1, Math.min(Math.floor(limit), PUBLIC_READ_LIMIT))
              : PUBLIC_READ_LIMIT)
          : limit
      if (typeof effectiveLimit === 'number') {
        query += ` LIMIT ${effectiveLimit}`
      }
      if (!publicRead && typeof offset === 'number') {
        query += ` OFFSET ${offset}`
      }

      const stmt = db.prepare(query).bind(...whereParams)
      const res = await stmt.all()
      const sanitizeOptions = normTable === 'users' && auth?.role !== 'admin'
        && hasWorkordersWritePermission(auth?.permissions)
        ? { allowUserLinePii: true }
        : undefined
      let rows = (res.results || [])
        .map((r) => sanitizeRowForRole(table, r, effectiveRole, sanitizeOptions))
        .filter((r) => r !== null)
      if (needsAppConfigKeyInjection) rows = stripInjectedColumns(rows, ['key'])
      if (needsWorkOrderIdInjection) rows = stripInjectedColumns(rows, ['WO_ID'])
      // Public tech roster: strip PII fields server-side (Line_ID, Telegram_ID, Phone).
      if (publicTechRoster) {
        const isTechFilter = Array.isArray(filters) && filters.some((f) => String(f?.column) === 'key' && String(f?.value) === PUBLIC_TECH_KEY)
        if (isTechFilter) {
          rows = rows.map((r) => ({ ...r, value: projectPublicTechnicians(r.value) }))
        }
      }
      return jr({ data: rows, error: null })
    }

    // A2) COUNT (for SettingsPage record counts)
    if (normAction === 'count') {
      if (!canCountWithFilters(auth?.role, normTable, filters)) {
        return jr({ data: null, error: 'Forbidden: restricted filter column in count query' }, 403)
      }
      const query = `SELECT COUNT(*) AS count FROM "${table}"${whereSql}`
      const res = await db.prepare(query).bind(...whereParams).first()
      return jr({ data: null, count: res?.count ?? 0, error: null })
    }

    // Helper: value serialization (objects/arrays -> JSON string)
    const serialize = (v) => (typeof v === 'object' && v !== null ? JSON.stringify(v) : v)

    // B) INSERT
    const ensureRepairRequestNo = async (rec, reservedReqNos = null) => {
      if (normTable !== 'repair_requests') return
      if (!rec.created_at) rec.created_at = new Date().toISOString()
      if (publicRepairInsert) return
      try {
        const reqNo = String(rec.request_no || '').trim()
        let needsNewReqNo = !reqNo || Boolean(reservedReqNos?.has?.(reqNo))
        if (reqNo && !needsNewReqNo) {
          const dup = await db.prepare('SELECT 1 FROM "repair_requests" WHERE "request_no" = ? LIMIT 1').bind(reqNo).first()
          if (dup) needsNewReqNo = true
        }
        if (needsNewReqNo) {
          rec.request_no = await generatePublicRequestNo(db, new Date(), Math.random, reservedReqNos)
        }
        reservedReqNos?.add?.(rec.request_no)
      } catch {}
    }

    const notifyRepairInsertIfNeeded = async (saved) => {
      if (normTable !== 'repair_requests' || body.skipNotification) return
      try {
        const notifRes = await dispatchServerRepairNotification(db, env, 'new_repair', saved)
        const totalSent = (notifRes?.sent?.supervisors || 0) + (notifRes?.sent?.technician || 0)
        if (notifRes?.ok && totalSent > 0) saved.server_notified = true
      } catch (notifErr) {
        console.warn('[D1 Query] Repair notification warning:', notifErr.message)
      }
    }

    if (normAction === 'insert') {
      const records = Array.isArray(data) ? data : [data]
      const inserted = []

      // D1 Batch optimization: execute all statements atomically in a single round-trip
      if (records.length > 1 && typeof db.batch === 'function') {
        const insertStmts = []
        const preparedRecords = []
        const reservedReqNos = new Set()

        for (const source of records) {
          if (!source || typeof source !== 'object') {
            return jr({ data: null, error: 'Insert requires a record object' }, 400)
          }
          const rec = { ...source }
          const sourceKeys = Object.keys(rec).filter((k) => k !== '_id' && k !== 'id')
          if (sourceKeys.length === 0) {
            return jr({ data: null, error: 'Insert requires at least one column value' }, 400)
          }
          if (!rec.id) rec.id = crypto.randomUUID()
          await ensureRepairRequestNo(rec, reservedReqNos)
          const keys = Object.keys(rec).filter((k) => k !== '_id')
          keys.forEach((k) => assertIdent(k, 'column name'))
          const cols = keys.map((k) => `"${k}"`).join(', ')
          const placeholders = keys.map(() => '?').join(', ')
          const values = keys.map((k) => serialize(rec[k]))

          const insertSql = `INSERT INTO "${table}" (${cols}) VALUES (${placeholders}) RETURNING *`
          insertStmts.push(db.prepare(insertSql).bind(...values))
          preparedRecords.push(rec)
        }

        const batchResults = await db.batch(insertStmts)
        for (let i = 0; i < batchResults.length; i++) {
          const resRow = batchResults[i]?.results?.[0] || preparedRecords[i]
          inserted.push(resRow)
          const recId = resRow.id || resRow.Technician_ID || resRow.WO_ID || resRow.ITEM || ''
          await logRealtimeEvent('INSERT', recId, resRow)
          await logAuditEvent('CREATE', recId, null, null, resRow, null)
          await notifyRepairInsertIfNeeded(resRow)
        }

        // The stored row may carry fields the caller never received (the
        // technician PII merge above), so the response must go through the same
        // role projection the upsert path uses.
        const safeBatchInserted = inserted
          .map((row) => sanitizeRowForRole(table, row, auth?.role || 'viewer'))
          .filter((row) => row !== null)
        return jr({ data: safeBatchInserted, error: null })
      }

      for (const source of records) {
        if (!source || typeof source !== 'object') {
          return jr({ data: null, error: 'Insert requires a record object' }, 400)
        }
        const rec = { ...source }
        // A record with no real columns would silently insert an all-NULL row
        // (the id below is generated, so it must not count as a column value).
        const sourceKeys = Object.keys(rec).filter((k) => k !== '_id' && k !== 'id')
        if (sourceKeys.length === 0) {
          return jr({ data: null, error: 'Insert requires at least one column value' }, 400)
        }
        // TEXT PRIMARY KEY accepts NULL in SQLite — always provide an id so
        // later update/delete by id can find the row.
        if (!rec.id) rec.id = crypto.randomUUID()
        await ensureRepairRequestNo(rec)
        const keys = Object.keys(rec).filter((k) => k !== '_id')
        keys.forEach((k) => assertIdent(k, 'column name'))
        const cols = keys.map((k) => `"${k}"`).join(', ')
        const placeholders = keys.map(() => '?').join(', ')

        const insertSql = `INSERT INTO "${table}" (${cols}) VALUES (${placeholders}) RETURNING *`
        let res = null
        const attemptedRequestNos = new Set()
        for (let attempt = 0; ; attempt += 1) {
          const values = keys.map((k) => serialize(rec[k]))
          try {
            res = await db.prepare(insertSql).bind(...values).first()
            break
          } catch (insertErr) {
            const uniqueRequestNo = normTable === 'repair_requests'
              && publicRepairInsert
              && /UNIQUE constraint failed: repair_requests\.request_no/i.test(String(insertErr?.message || insertErr))
            if (!uniqueRequestNo || attempt >= 4) throw insertErr
            if (rec.request_no) attemptedRequestNos.add(String(rec.request_no))
            const nextRequestNo = await generatePublicRequestNo(db, new Date(), Math.random, attemptedRequestNos)
            attemptedRequestNos.add(String(nextRequestNo))
            rec.request_no = nextRequestNo
          }
        }
        const saved = res || rec
        inserted.push(saved)

        const recId = saved.id || saved.Technician_ID || saved.WO_ID || saved.ITEM || ''
        await logRealtimeEvent('INSERT', recId, saved)
        await logAuditEvent('CREATE', recId, null, null, saved, null)
        await notifyRepairInsertIfNeeded(saved)
      }

      // Same role projection as upsert: the row stored above may hold restored
      // technician PII that a non-admin must not read back.
      const safeInserted = inserted
        .map((row) => sanitizeRowForRole(table, row, auth?.role || 'viewer'))
        .filter((row) => row !== null)
      return jr({ data: Array.isArray(data) ? safeInserted : safeInserted[0], error: null })
    }

    // C) UPDATE — filters are mandatory to prevent mass overwrite
    if (normAction === 'update') {
      if (!Array.isArray(filters) || filters.length === 0) {
        return jr({ data: null, error: 'Update requires at least one filter' }, 400)
      }
      // A3: the stock ledger is only writable through the atomic stock
      // endpoints. Generic updates would let a stale client rewrite
      // Qty_Before/Qty_After (or any other ledger field) without touching the
      // sparepart balance. Part_ID marker moves use /api/d1/stock-txn-marker.
      if (normTable === 'stocktransactions') {
        return jr({ data: null, error: STOCK_TXN_GENERIC_UPDATE_ERROR }, 409)
      }
      const updateData = { ...data }
      delete updateData._id
      // A password change must revoke every existing session. The client cannot
      // be trusted to compute the next token_version (a stale read can equal the
      // new version and leave sessions alive), so bump it atomically here and
      // ignore whatever the client sent.
      const bumpTokenVersion = normTable === 'users' && getFieldCaseInsensitive(updateData, 'password_hash').has
      if (normTable === 'users') {
        deleteFieldCaseInsensitive(updateData, 'token_version')
        deleteFieldCaseInsensitive(updateData, 'tokens_revoked_before')
      }

      // Fetch existing rows before update to compute diff. This read also feeds
      // the technician PII merge below, so it must run before the payload is
      // frozen into keys/setValues.
      let oldRows = []
      let oldRowsReadFailed = false
      try {
        const findOldSql = `SELECT * FROM "${table}"${whereSql}`
        const findOldRes = await db.prepare(findOldSql).bind(...whereParams).all()
        oldRows = findOldRes?.results || []
      } catch {
        oldRowsReadFailed = true
      }

      // Legacy technician registry: a non-admin client writes back the
      // PII-redacted Comment it read. Merge stored PII for retained technicians.
      const commentField = getFieldCaseInsensitive(updateData, 'Comment')
      if (auth?.role !== 'admin' && normTable === 'workorders' && commentField.has) {
        if (oldRowsReadFailed) {
          // Without the pre-read the target row cannot be classified. Only a
          // technician-registry-shaped Comment can lose PII here, so only that
          // write fails closed — a normal work-order note proceeds.
          if (looksLikeTechnicianRegistry(commentField.value) || isEmptyJsonArray(commentField.value)) {
            return jr({ data: null, error: WORKORDER_READ_FAILED_ERROR }, 503)
          }
        } else {
          const sysRow = oldRows.find((r) => resolveWorkOrderRowId(r) === SYS_TECHNICIANS_WO_ID)
          const storedComment = getFieldCaseInsensitive(sysRow, 'Comment')
          if (storedComment.has) {
            if (hasTechnicianRename(commentField.value, storedComment.value)) {
              return jr({ data: null, error: NON_ADMIN_TECHNICIAN_RENAME_ERROR }, 403)
            }
            const mergedComment = mergeTechnicianPiiValue(commentField.value, storedComment.value)
            if (isEmptyRegistryWrite(mergedComment)) {
              return jr({ data: null, error: EMPTY_TECHNICIAN_REGISTRY_ERROR }, 409)
            }
            updateData[commentField.key] = mergedComment
          }
        }
      }

      const keys = Object.keys(updateData)
      if (keys.length === 0) {
        return jr({ data: null, error: 'No data to update' }, 400)
      }
      keys.forEach((k) => assertIdent(k, 'column name'))

      const bumpCasVersion = normTable === 'spareparts'
        && oldRows.some((row) => row && Object.prototype.hasOwnProperty.call(row, 'Cas_Version'))
      if (normTable === 'spareparts' && oldRowsReadFailed) {
        return jr({ data: null, error: SPAREPART_VERSION_READ_FAILED_ERROR }, 503)
      }
      const casVersionToken = bumpCasVersion
        ? `${new Date().toISOString()}_${Math.random().toString(36).slice(2, 10)}`
        : ''

      const setClauses = keys.map((k) => `"${k}" = ?`).join(', ')
        + (bumpTokenVersion ? ', "token_version" = COALESCE("token_version", 0) + 1' : '')
        + (bumpCasVersion ? ', "Cas_Version" = ?' : '')
      const setValues = keys.map((k) => serialize(updateData[k]))
      if (bumpCasVersion) setValues.push(casVersionToken)

      const atomicLastAdminGuard =
        normTable === 'users' && auth?.role === 'admin' && recordRemovesAdmin(updateData, 'admin', 'active')
          ? buildLastAdminTargetGuardSql(whereSql)
          : ''
      const effectiveWhereSql = atomicLastAdminGuard
        ? (whereSql ? `${whereSql}${atomicLastAdminGuard}` : ` WHERE 1=1${atomicLastAdminGuard}`)
        : whereSql

      const updateSql = `UPDATE "${table}" SET ${setClauses}${effectiveWhereSql} RETURNING *`
      const updateBindParams = atomicLastAdminGuard && whereSql
        ? [...setValues, ...whereParams, ...whereParams]
        : [...setValues, ...whereParams]
      const stmt = db.prepare(updateSql).bind(...updateBindParams)
      const res = await stmt.all()
      const updatedRows = res.results || []
      if (
        atomicLastAdminGuard
        && updatedRows.length === 0
        && (oldRowsReadFailed || oldRows.some((r) => r.role === 'admin' && r.status !== 'inactive'))
      ) {
        return jr({ data: null, error: 'ต้องมีผู้ดูแลระบบที่ใช้งานอยู่อย่างน้อย 1 คน' }, 409)
      }

      for (let i = 0; i < updatedRows.length; i++) {
        const row = updatedRows[i]
        const oldRow = oldRows.find((o) => (o.id && o.id === row.id) || (o.RecordID && o.RecordID === row.RecordID)) || oldRows[i] || {}
        const recId = row.id || row.Technician_ID || row.WO_ID || row.ITEM || ''
        await logRealtimeEvent('UPDATE', recId, row)

        const changedKeys = keys.filter((k) => serialize(oldRow[k]) !== serialize(row[k]))
        const oldDiff = {}
        const newDiff = {}
        changedKeys.forEach((k) => {
          oldDiff[k] = oldRow[k]
          newDiff[k] = row[k]
        })

        await logAuditEvent(
          'UPDATE',
          recId,
          changedKeys.join(', '),
          Object.keys(oldDiff).length > 0 ? oldDiff : null,
          Object.keys(newDiff).length > 0 ? newDiff : row,
          null
        )

        if (
          normTable === 'repair_requests' &&
          String(row.status || '').trim().toUpperCase() === 'COMPLETED' &&
          String(oldRow.status || '').trim().toUpperCase() !== 'COMPLETED'
        ) {
          await autoCloseInterruptionsForCompletedRepair(db, row, new Date().toISOString())
        }

        if (normTable === 'repair_requests' && !body.skipNotification && row.status === 'APPROVED' && row.technician_name && oldRow.status !== 'APPROVED') {
          try {
            const notifRes = await dispatchServerRepairNotification(db, env, 'approve', row)
            const totalSent = (notifRes?.sent?.supervisors || 0) + (notifRes?.sent?.technician || 0)
            if (notifRes?.ok && totalSent > 0) row.server_notified = true
          } catch (notifErr) {
            console.warn('[D1 Query] Repair approval notification warning:', notifErr.message)
          }
        }
      }

      const safeUpdatedRows = updatedRows
        .map((row) => sanitizeRowForRole(table, row, auth?.role || 'viewer'))
        .filter((row) => row !== null)
      return jr({ data: safeUpdatedRows.length === 1 ? safeUpdatedRows[0] : safeUpdatedRows, error: null })
    }

    // D) DELETE — filters are mandatory
    if (normAction === 'delete') {
      if (!Array.isArray(filters) || filters.length === 0) {
        return jr({ data: null, error: 'Delete requires at least one filter' }, 400)
      }
      // A3: deleting a ledger row must prove the stock move was already undone
      // (or never applied). The marker endpoint re-checks live stock in the
      // same DELETE statement; the generic API cannot.
      if (normTable === 'stocktransactions') {
        return jr({ data: null, error: STOCK_TXN_GENERIC_DELETE_ERROR }, 409)
      }

      let deletedRecs = []
      let deletedRecsReadFailed = false
      try {
        const findSql = `SELECT * FROM "${table}"${whereSql}`
        const findRes = await db.prepare(findSql).bind(...whereParams).all()
        deletedRecs = findRes?.results || []
      } catch {
        deletedRecsReadFailed = true
      }
      if (normTable === 'users' && auth?.role === 'admin' && deletedRecsReadFailed) {
        return jr(
          { data: null, error: 'ไม่สามารถตรวจสอบผู้ดูแลระบบได้ชั่วคราว กรุณาลองใหม่อีกครั้ง' },
          503
        )
      }
      if (normTable === 'spareparts') {
        if (deletedRecsReadFailed) {
          return jr(
            { data: null, error: 'ไม่สามารถตรวจสอบสต็อกอะไหล่ก่อนลบได้ กรุณาลองใหม่อีกครั้ง' },
            503
          )
        }
        const nonZeroPart = deletedRecs.find((row) => Number(row?.Stock_Qty ?? 0) !== 0)
        if (nonZeroPart) {
          return jr(
            {
              data: null,
              error: `ไม่สามารถลบอะไหล่ ${nonZeroPart.Part_Code || nonZeroPart.id || ''} ที่ยังมีสต็อกคงเหลือได้ กรุณาปรับยอดสต็อกให้เป็น 0 ก่อนลบ`,
            },
            409
          )
        }
        for (const row of deletedRecs) {
          const partId = String(row?.id || row?._id || '').trim()
          if (!partId) continue
          let linked = []
          try {
            const linkedRes = await db
              .prepare('SELECT id FROM stocktransactions WHERE Part_ID = ? LIMIT 1')
              .bind(partId)
              .all()
            linked = linkedRes?.results || []
          } catch {
            return jr(
              { data: null, error: 'ไม่สามารถตรวจสอบประวัติการเคลื่อนไหวสต็อกก่อนลบได้ กรุณาลองใหม่อีกครั้ง' },
              503
            )
          }
          if (linked.length > 0) {
            return jr(
              {
                data: null,
                error: `ไม่สามารถลบอะไหล่ ${row?.Part_Code || partId} ที่มีประวัติการเคลื่อนไหวสต็อกได้`,
              },
              409
            )
          }
        }
      }

      const lastAdminDeleteGuard =
        normTable === 'users' && auth?.role === 'admin'
          ? buildLastAdminTargetGuardSql(whereSql)
          : ''
      const atomicLastAdminDeleteGuard =
        lastAdminDeleteGuard && deletedRecs.some((r) => r.role === 'admin' && r.status !== 'inactive')
      // TOCTOU guard: re-check stock and ledger ownership inside the DELETE, not
      // just in the pre-read. A concurrent PO receive can commit after the read.
      const sparepartDeleteGuard = normTable === 'spareparts'
        ? ' AND "Stock_Qty" = 0 AND NOT EXISTS (SELECT 1 FROM stocktransactions WHERE stocktransactions.Part_ID = spareparts.id)'
        : ''
      const effectiveDeleteWhere = `${whereSql}${lastAdminDeleteGuard}${sparepartDeleteGuard}`
      const deleteSql = `DELETE FROM "${table}"${effectiveDeleteWhere}`
      const deleteBindParams = lastAdminDeleteGuard && whereSql
        ? [...whereParams, ...whereParams]
        : [...whereParams]
      const delRes = await db.prepare(deleteSql).bind(...deleteBindParams).run()
      if (atomicLastAdminDeleteGuard && delRes?.meta && typeof delRes.meta.changes === 'number' && delRes.meta.changes === 0) {
        return jr({ data: null, error: 'ต้องมีผู้ดูแลระบบที่ใช้งานอยู่อย่างน้อย 1 คน' }, 409)
      }
      if (
        normTable === 'spareparts'
        && delRes?.meta
        && typeof delRes.meta.changes === 'number'
        && delRes.meta.changes === 0
      ) {
        return jr(
          {
            data: null,
            error: 'ไม่สามารถลบอะไหล่ได้: สต็อกหรือประวัติการเคลื่อนไหวถูกแก้ไขระหว่างตรวจสอบ กรุณาลองใหม่',
          },
          409
        )
      }

      for (const r of deletedRecs) {
        const recId = r.id || r.Technician_ID || r.WO_ID || r.ITEM || ''
        await logRealtimeEvent('DELETE', recId, { id: recId })
        await logAuditEvent('DELETE', recId, null, r, null, null)
      }

      return jr({ data: null, error: null })
    }

    // E) UPSERT — supports single record or array
    if (normAction === 'upsert') {
      // A3: ON CONFLICT DO UPDATE is another write path into the ledger and
      // must not bypass the update guard above.
      if (normTable === 'stocktransactions') {
        return jr({ data: null, error: STOCK_TXN_GENERIC_UPDATE_ERROR }, 409)
      }
      // A3: prevent non-privileged callers from bypassing repair_requests update guards via upsert.
      if (normTable === 'repair_requests') {
        if (!isPrivilegedRepairActor(auth)) {
          return jr({ data: null, error: 'ไม่อนุญาต: เฉพาะหัวหน้างานหรือผู้ดูแลระบบเท่านั้นที่ upsert ใบแจ้งซ่อมได้' }, 403)
        }
      }
      const conflictCol = assertIdent(onConflict || 'id', 'conflict column')
      const records = Array.isArray(data) ? data : [data]
      const savedRows = []

      // D1 Batch optimization: execute all upserts atomically in a single round-trip
      if (records.length > 1 && typeof db.batch === 'function') {
        const upsertStmts = []
        const preparedRecords = []
        const preparedHasUpdate = []
        const preparedGuardApplied = []

        for (const source of records) {
          if (!source || typeof source !== 'object') {
            return jr({ data: null, error: 'Upsert requires a record object' }, 400)
          }
          const rec = { ...source }
          delete rec._id
          if (normTable === 'users') {
            deleteFieldCaseInsensitive(rec, 'token_version')
            deleteFieldCaseInsensitive(rec, 'tokens_revoked_before')
          }
          const sourceKeys = Object.keys(rec).filter((k) => k !== 'id')
          if (sourceKeys.length === 0) {
            return jr({ data: null, error: 'Upsert requires at least one column value' }, 400)
          }
          if (!rec.id) rec.id = crypto.randomUUID()
          const keys = Object.keys(rec)
          keys.forEach((k) => assertIdent(k, 'column name'))
          const cols = keys.map((k) => `"${k}"`).join(', ')
          const placeholders = keys.map(() => '?').join(', ')
          const updateKeys = keys.filter((k) => k !== conflictCol && k !== 'id')
          const passwordChanged = normTable === 'users' && getFieldCaseInsensitive(rec, 'password_hash').has
          const values = keys.map((k) => serialize(rec[k]))
          const guardApplied = updateKeys.length > 0
            && normTable === 'users'
            && auth?.role === 'admin'
            && recordRemovesAdmin(rec, 'admin', 'active')
          const guardCondition = guardApplied ? buildLastAdminUpsertGuardSql(table) : ''
          const updateSetParts = updateKeys.map((k, idx) => {
            if (guardCondition && idx === 0) {
              return `"${k}" = CASE WHEN ${guardCondition} THEN excluded."${k}" ELSE json('last_admin_guard') END`
            }
            return `"${k}" = excluded."${k}"`
          })
          if (passwordChanged) updateSetParts.push('"token_version" = COALESCE("token_version", 0) + 1')
          const updateSets = updateSetParts.join(', ')

          const upsertSql = updateSets
            ? `INSERT INTO "${table}" (${cols}) VALUES (${placeholders}) ON CONFLICT ("${conflictCol}") DO UPDATE SET ${updateSets} RETURNING *`
            : `INSERT INTO "${table}" (${cols}) VALUES (${placeholders}) ON CONFLICT ("${conflictCol}") DO NOTHING RETURNING *`
          upsertStmts.push(db.prepare(upsertSql).bind(...values))
          preparedRecords.push(rec)
          preparedHasUpdate.push(Boolean(updateSets))
          preparedGuardApplied.push(guardApplied)
        }

        // Run promotions/inserts before guarded demotions so a batch that both
        // promotes a new admin and demotes an old one is not rejected merely
        // because the demotion statement appears first in the payload.
        const batchOrder = [
          ...upsertStmts.map((_, i) => i).filter((i) => !preparedGuardApplied[i]),
          ...upsertStmts.map((_, i) => i).filter((i) => preparedGuardApplied[i]),
        ]
        const orderedUpsertStmts = batchOrder.map((i) => upsertStmts[i])
        let batchResults = []
        try {
          const orderedResults = await db.batch(orderedUpsertStmts)
          batchResults = new Array(upsertStmts.length)
          batchOrder.forEach((originalIndex, position) => {
            batchResults[originalIndex] = orderedResults[position]
          })
        } catch (batchErr) {
          const batchMsg = String(batchErr?.message || batchErr || '')
          if (/last_admin_guard|malformed JSON/i.test(batchMsg)) {
            return jr({ data: null, error: 'ต้องมีผู้ดูแลระบบที่ใช้งานอยู่อย่างน้อย 1 คน' }, 409)
          }
          throw batchErr
        }
        const blockedIndex = preparedGuardApplied.findIndex((applied, i) => (
          applied && !(batchResults[i]?.results?.[0])
        ))
        if (blockedIndex !== -1) {
          return jr({ data: null, error: 'ต้องมีผู้ดูแลระบบที่ใช้งานอยู่อย่างน้อย 1 คน' }, 409)
        }
        for (let i = 0; i < batchResults.length; i++) {
          const rawRow = batchResults[i]?.results?.[0] || null
          if (!preparedHasUpdate[i] && !rawRow) continue
          const resRow = rawRow || preparedRecords[i]
          savedRows.push(resRow)
          const recId = resRow.id || resRow[conflictCol] || resRow.ITEM || ''
          await logRealtimeEvent('UPSERT', recId, resRow)
          await logAuditEvent('UPDATE', recId, null, null, resRow, `บันทึกข้อมูล (Upsert) ใน ${TABLE_MODULE_MAP[table.toLowerCase()]?.label || table} (รหัส: ${recId})`)
        }

        const safeSavedRows = savedRows
          .map((row) => sanitizeRowForRole(table, row, auth?.role || 'viewer'))
          .filter((row) => row !== null)
        return jr({ data: safeSavedRows, error: null })
      }

      for (const source of records) {
        if (!source || typeof source !== 'object') {
          return jr({ data: null, error: 'Upsert requires a record object' }, 400)
        }
        const rec = { ...source }
        delete rec._id
        if (normTable === 'users') {
          deleteFieldCaseInsensitive(rec, 'token_version')
          deleteFieldCaseInsensitive(rec, 'tokens_revoked_before')
        }
        const sourceKeys = Object.keys(rec).filter((k) => k !== 'id')
        if (sourceKeys.length === 0) {
          return jr({ data: null, error: 'Upsert requires at least one column value' }, 400)
        }
        if (!rec.id) rec.id = crypto.randomUUID()
        const keys = Object.keys(rec)
        keys.forEach((k) => assertIdent(k, 'column name'))
        const cols = keys.map((k) => `"${k}"`).join(', ')
        const placeholders = keys.map(() => '?').join(', ')
        const passwordChanged = normTable === 'users' && getFieldCaseInsensitive(rec, 'password_hash').has
        const updateSetParts = keys.filter((k) => k !== conflictCol && k !== 'id').map((k) => `"${k}" = excluded."${k}"`)
        if (passwordChanged) updateSetParts.push('"token_version" = COALESCE("token_version", 0) + 1')
        const updateSets = updateSetParts.join(', ')
        const values = keys.map((k) => serialize(rec[k]))
        const guardApplied = Boolean(updateSets)
          && normTable === 'users'
          && auth?.role === 'admin'
          && recordRemovesAdmin(rec, 'admin', 'active')
        const guardSql = guardApplied ? ` WHERE ${buildLastAdminUpsertGuardSql(table)}` : ''

        const upsertSql = updateSets
          ? `INSERT INTO "${table}" (${cols}) VALUES (${placeholders}) ON CONFLICT ("${conflictCol}") DO UPDATE SET ${updateSets}${guardSql} RETURNING *`
          : `INSERT INTO "${table}" (${cols}) VALUES (${placeholders}) ON CONFLICT ("${conflictCol}") DO NOTHING RETURNING *`
        const res = await db.prepare(upsertSql).bind(...values).first()
        if (guardApplied && !res) {
          return jr({ data: null, error: 'ต้องมีผู้ดูแลระบบที่ใช้งานอยู่อย่างน้อย 1 คน' }, 409)
        }
        if (!updateSets && !res) continue
        const saved = res || rec
        savedRows.push(saved)

        const recId = saved.id || saved[conflictCol] || saved.ITEM || ''
        await logRealtimeEvent('UPSERT', recId, saved)
        await logAuditEvent('UPDATE', recId, null, null, saved, `บันทึกข้อมูล (Upsert) ใน ${TABLE_MODULE_MAP[table.toLowerCase()]?.label || table} (รหัส: ${recId})`)
      }

      const safeSavedRows = savedRows
        .map((row) => sanitizeRowForRole(table, row, auth?.role || 'viewer'))
        .filter((row) => row !== null)
      return jr({ data: Array.isArray(data) ? safeSavedRows : (safeSavedRows[0] ?? null), error: null })
    }

    return jr({ data: null, error: `Unsupported action: ${action}` }, 400)
  } catch (err) {
    console.error('D1 Query Error:', err)
    const message = String(err?.message || '')
    const missingColumn = message.match(/no such column:\s*["']?([A-Za-z0-9_]+)/i)
      || message.match(/has no column named\s*["']?([A-Za-z0-9_]+)/i)
    // Missing-column errors must reach the client schema-retry wrapper with the
    // column name intact; masking them as "Invalid request" makes every
    // work-order completion fail after the first column the local schema lacks.
    // Only expose the column name, not the full D1 error/query.
    if (missingColumn) {
      return jr({ data: null, error: `no such column: ${missingColumn[1]}` }, 500)
    }
    if (/UNIQUE constraint failed: repair_requests\.request_no/i.test(message)) {
      return jr({ data: null, error: 'เลขที่ใบแจ้งซ่อมนี้ถูกใช้แล้ว กรุณาใช้เลขอื่น' }, 409)
    }
    const isClientError = /Unsupported filter operator|Invalid (identifier|table|conflict|JSON|filter column|order column|column name)/i.test(message)
    return jr(
      { data: null, error: isClientError ? 'Invalid request' : (message || 'เกิดข้อผิดพลาดของระบบ') },
      isClientError ? 400 : 500
    )
  }
}
