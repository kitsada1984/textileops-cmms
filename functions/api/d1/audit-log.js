// Cloudflare Pages Function: safe append endpoint for client-side detailed audit entries.
// The generic /api/d1/query route keeps auditlogs server/admin-only; this narrow
// endpoint lets active non-viewer users append sanitized entries while deriving
// the actor from the verified session instead of trusting client-supplied User.

import {
  corsHeaders,
  jsonResponse,
  verifyAuthToken,
  getBearerToken,
  resolveLiveAuthUser,
} from '../_auth.js'
import { sanitizeRowForRole } from './query.js'

const MAX_MODULE_LENGTH = 100
const MAX_ACTION_LENGTH = 100
const FIELD_LIMITS = {
  RecordID: 200,
  FieldName: 200,
  OldValue: 10000,
  NewValue: 10000,
  Comment: 2000,
}
const ALLOWED_APPEND_ENTRIES = {
  PM: {
    CHECK_PLAN: ['CenterCheck'],
    BACKFILL_PM_LAST_DATE: ['Last_PM_Date'],
    CREATE: ['CREATE_PLAN'],
    UPDATE: ['UPDATE_PLAN', 'LOG_PM', 'EDIT_PLAN'],
    DELETE: ['MERGE_DUPLICATE'],
  },
  PM_NEEDLE: {
    CREATE: ['NeedleCondition'],
    UPDATE: ['NeedleCondition'],
  },
  CYLINDERS: {
    UPDATE: ['MachineChange', 'CylinderUpdate'],
    SWAP: ['SwapCylinder'],
  },
}

function newId() {
  return crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}_${Math.random().toString(36).slice(2)}`
}

export async function onRequestOptions(context) {
  return new Response(null, { status: 204, headers: corsHeaders(context?.request) })
}

export async function onRequestPost(context) {
  const { request, env } = context
  const jr = (data, status) => jsonResponse(data, status, request)
  const db = env?.DB || env?.textileops_db
  if (!db) return jr({ data: null, error: 'D1 Database binding (DB) not configured' }, 500)

  let body
  try {
    body = await request.json()
  } catch {
    return jr({ data: null, error: 'Invalid JSON body' }, 400)
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return jr({ data: null, error: 'Audit payload must be an object' }, 400)
  }

  const auth = await resolveLiveAuthUser(db, await verifyAuthToken(env, getBearerToken(request)))
  if (!auth || auth._inactive) {
    return jr({ data: null, error: 'Unauthorized: missing, invalid, or inactive token' }, 401)
  }
  if (auth.role === 'viewer') {
    return jr({ data: null, error: 'Forbidden: view-only account' }, 403)
  }

  const moduleName = String(body.Module ?? '').trim()
  const actionType = String(body.ActionType ?? '').trim()
  if (!moduleName || !actionType) {
    return jr({ data: null, error: 'Module and ActionType are required' }, 400)
  }
  if (moduleName.length > MAX_MODULE_LENGTH || actionType.length > MAX_ACTION_LENGTH) {
    return jr({ data: null, error: 'Module or ActionType is too long' }, 400)
  }

  const fields = {}
  for (const [key, limit] of Object.entries(FIELD_LIMITS)) {
    const raw = body[key]
    if (raw === undefined || raw === null) {
      fields[key] = null
      continue
    }
    if (typeof raw === 'object') {
      return jr({ data: null, error: `${key} must be a string` }, 400)
    }
    fields[key] = String(raw).slice(0, limit)
  }

  const moduleEntries = Object.prototype.hasOwnProperty.call(ALLOWED_APPEND_ENTRIES, moduleName)
    ? ALLOWED_APPEND_ENTRIES[moduleName]
    : null
  const allowedFields = moduleEntries && Object.prototype.hasOwnProperty.call(moduleEntries, actionType)
    ? moduleEntries[actionType]
    : null
  if (!allowedFields || !fields.FieldName || !allowedFields.includes(fields.FieldName)) {
    return jr({ data: null, error: 'Module, ActionType, or FieldName is not allowed for audit append' }, 400)
  }

  const actor = String(auth.username || auth.uid || 'system')
  const id = newId()
  const recordId = fields.RecordID || ''
  const createdAt = new Date().toISOString()
  const insertedRow = {
    id,
    Module: moduleName,
    ActionType: actionType,
    RecordID: recordId,
    FieldName: fields.FieldName,
    OldValue: fields.OldValue,
    NewValue: fields.NewValue,
    User: actor,
    Comment: fields.Comment,
    created_at: createdAt,
  }
  try {
    await db.prepare(
      "INSERT INTO auditlogs (id, Module, ActionType, RecordID, FieldName, OldValue, NewValue, User, Comment, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))"
    ).bind(
      id,
      moduleName,
      actionType,
      recordId,
      fields.FieldName,
      fields.OldValue,
      fields.NewValue,
      actor,
      fields.Comment
    ).run()
  } catch (err) {
    return jr({ data: null, error: err?.message || 'บันทึก audit log ไม่สำเร็จ' }, 500)
  }

  try {
    const safeRow = sanitizeRowForRole('auditlogs', insertedRow, 'viewer') ?? { id }
    await db.prepare(
      "INSERT INTO _d1_change_log (table_name, action, record_id, data, created_at) VALUES (?, ?, ?, ?, datetime('now'))"
    ).bind('auditlogs', 'INSERT', String(id), JSON.stringify(safeRow)).run()
  } catch (changeErr) {
    console.warn('Audit log realtime change log warning:', changeErr?.message)
  }

  return jr({ data: insertedRow, error: null }, 200)
}
