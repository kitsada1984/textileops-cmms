// functions/api/d1/stock-cas.js
// Cloudflare Pages Function: atomic conditional stock update for spareparts.
// Prevents two clients that read the same stock from both writing a stale value.
// SECURITY: authenticated Bearer token + live role/permission check; no raw SQL
// from input. Successful writes also produce an audit row, and an optional
// ledger row can be committed in the same atomic D1 batch.

import {
  corsHeaders,
  jsonResponse,
  verifyAuthToken,
  getBearerToken,
  resolveLiveAuthUser,
} from '../_auth.js'

const MAX_ID_LENGTH = 200
const MAX_STATUS_LENGTH = 50
const STOCK_CAS_METADATA_FIELDS = new Set([
  'Part_Code',
  'Part_Name_TH',
  'Part_Name_EN',
  'Category',
  'Unit',
  'Unit_Price',
  'Location_Store',
  'Min_Qty',
  'Supplier',
  'Remark',
  'Compatible_Machines',
  'ImageUrl',
])

// Menus that grant stock-writing ability. `purchasing` is required because PO
// receiving adjusts existing spare-part stock through this CAS endpoint.
const STOCK_WRITE_MENUS = ['spareparts', 'stock', 'purchasing']
const STOCK_TXN_ALLOWED_FIELDS = new Set([
  'TXN_ID',
  'TXN_Type',
  'Reference',
  'Reference_Type',
  'Note',
  'Performed_By',
  'created_at',
])
const MAX_TXN_ID_LENGTH = 120
const MAX_TXN_TYPE_LENGTH = 50
const MAX_TXN_TEXT_LENGTH = 500
const MAX_TXN_REFERENCE_TYPE_LENGTH = 50

export async function onRequestOptions(context) {
  return new Response(null, { status: 204, headers: corsHeaders(context?.request) })
}

/**
 * Shared write-permission rule for D1 endpoints.
 * Admin can always write. Everyone else must have `add` or `edit` granted on at
 * least one of the supplied menu keys in their live `users.permissions` JSON.
 */
export function hasMenuWritePermission(auth, menuKeys = []) {
  if (!auth) return false
  if (auth.role === 'admin') return true
  const permissions = auth?.permissions && typeof auth.permissions === 'object' ? auth.permissions : {}
  const keys = Array.isArray(menuKeys) ? menuKeys : [menuKeys]
  return keys.some((menu) => {
    const actions = permissions[menu]
    return Array.isArray(actions) && (actions.includes('add') || actions.includes('edit'))
  })
}

// Deleting a ledger row must require the same `delete` action the UI and the
// generic query gate enforce; add/edit alone must not authorize a delete.
export function hasMenuDeletePermission(auth, menuKeys = []) {
  if (!auth) return false
  if (auth.role === 'admin') return true
  const permissions = auth?.permissions && typeof auth.permissions === 'object' ? auth.permissions : {}
  const keys = Array.isArray(menuKeys) ? menuKeys : [menuKeys]
  return keys.some((menu) => {
    const actions = permissions[menu]
    return Array.isArray(actions) && actions.includes('delete')
  })
}

// Updates (e.g. linking a recovery marker) keep the generic `edit` rule.
export function hasMenuEditPermission(auth, menuKeys = []) {
  if (!auth) return false
  if (auth.role === 'admin') return true
  const permissions = auth?.permissions && typeof auth.permissions === 'object' ? auth.permissions : {}
  const keys = Array.isArray(menuKeys) ? menuKeys : [menuKeys]
  return keys.some((menu) => {
    const actions = permissions[menu]
    return Array.isArray(actions) && actions.includes('edit')
  })
}

function parseStockTxn(input) {
  if (input === undefined || input === null) return { value: null }
  if (typeof input !== 'object' || Array.isArray(input)) {
    return { error: 'txn must be an object' }
  }

  const txnType = String(input.TXN_Type ?? '').trim()
  if (!txnType) return { error: 'txn.TXN_Type is required' }
  if (txnType.length > MAX_TXN_TYPE_LENGTH) return { error: 'txn.TXN_Type is too long' }

  const txn = {
    TXN_Type: txnType,
    Reference: '',
    Reference_Type: 'MANUAL',
    Note: '',
    Performed_By: '',
  }

  for (const [key, value] of Object.entries(input)) {
    if (!STOCK_TXN_ALLOWED_FIELDS.has(key)) {
      return { error: `Field not allowed in txn: ${key}` }
    }
    if (key === 'TXN_Type') continue
    if (value !== null && typeof value === 'object') {
      return { error: `Field value must be a primitive in txn: ${key}` }
    }
    txn[key] = value === null || value === undefined ? '' : String(value).trim()
  }

  if (txn.Reference_Type.length > MAX_TXN_REFERENCE_TYPE_LENGTH) {
    return { error: 'txn.Reference_Type is too long' }
  }
  if (txn.TXN_ID !== undefined) {
    const id = String(txn.TXN_ID || '').trim()
    if (!id || id.length > MAX_TXN_ID_LENGTH) {
      return { error: 'txn.TXN_ID is invalid' }
    }
    txn.TXN_ID = id
  }
  for (const key of ['Reference', 'Note', 'Performed_By', 'created_at']) {
    if (typeof txn[key] === 'string' && txn[key].length > MAX_TXN_TEXT_LENGTH) {
      return { error: `txn.${key} is too long` }
    }
  }
  if (txn.created_at && !Number.isFinite(Date.parse(txn.created_at))) {
    return { error: 'txn.created_at is invalid' }
  }
  // Mirror buildStockTxnRecord's default so server-created ledger rows stay
  // consistent with browser-created ones.
  if (!txn.Reference_Type) txn.Reference_Type = 'MANUAL'

  return { value: txn }
}

export function parseStrictFiniteNumber(value) {
  if (value === null || value === undefined || typeof value === 'boolean') return null
  if (typeof value !== 'number' && typeof value !== 'string') return null
  if (typeof value === 'string' && value.trim() === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function parseStockCasBody(body = {}) {
  const id = String(body?.id || '').trim()
  const expectedStock = parseStrictFiniteNumber(body?.expectedStock)
  const stockQty = parseStrictFiniteNumber(body?.stockQty)
  const status = String(body?.status ?? '').trim()
  const expectedUpdatedAt = String(body?.expectedUpdatedAt ?? '').trim()

  if (!id) return { error: 'id is required' }
  if (id.length > MAX_ID_LENGTH) return { error: 'id is too long' }
  if (expectedStock === null) return { error: 'expectedStock must be a finite number' }
  if (stockQty === null || stockQty < 0) return { error: 'stockQty must be a non-negative number' }
  if (!status) return { error: 'status is required' }
  if (status.length > MAX_STATUS_LENGTH) return { error: 'status is too long' }

  const fields = {}
  if (body?.fields !== undefined && body?.fields !== null) {
    if (typeof body.fields !== 'object' || Array.isArray(body.fields)) {
      return { error: 'fields must be an object' }
    }
    for (const [key, value] of Object.entries(body.fields)) {
      if (!STOCK_CAS_METADATA_FIELDS.has(key)) {
        return { error: `Field not allowed: ${key}` }
      }
      if (value !== null && typeof value === 'object') {
        return { error: `Field value must be a primitive: ${key}` }
      }
      fields[key] = value
    }
  }

  const txn = parseStockTxn(body?.txn)
  if (txn.error) return { error: txn.error }

  return { value: { id, expectedStock, stockQty, status, fields, txn: txn.value, expectedUpdatedAt } }
}

function newRowId() {
  return crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}_${Math.random().toString(36).slice(2, 12)}`
}

function pad(value, size = 2) {
  return String(value).padStart(size, '0')
}

// Server-side ledger id. Keeps the client `SM-YYYYMMDD-...` date prefix that
// getStockTxnDate parses, plus random entropy so two same-millisecond writes
// can never collide with the unique TXN_ID index.
function generateStockTxnId(date = new Date()) {
  const stamp = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`
  const time = `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}${pad(date.getMilliseconds(), 3)}`
  const entropy = Math.random().toString(36).slice(2, 6).padEnd(4, '0')
  return `SM-${stamp}-${time}${entropy}`
}

async function logRealtimeEvent(db, record) {
  try {
    await db
      .prepare(
        "INSERT INTO _d1_change_log (table_name, action, record_id, data, created_at) VALUES (?, ?, ?, ?, datetime('now'))"
      )
      .bind('spareparts', 'UPDATE', String(record?.id || ''), JSON.stringify(record || {}))
      .run()
  } catch (logErr) {
    console.warn('Stock CAS change log write failed:', logErr?.message)
  }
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
  if (!hasMenuWritePermission(auth, STOCK_WRITE_MENUS)) {
    return jr(
      {
        data: null,
        error: 'ไม่อนุญาต: ต้องมีสิทธิ์เพิ่มหรือแก้ไขในเมนูอะไหล่ / เคลื่อนไหวสต็อก / จัดซื้อ',
      },
      403
    )
  }

  const parsed = parseStockCasBody(body)
  if (parsed.error) {
    return jr({ data: null, error: parsed.error }, 400)
  }

  const { id, expectedStock, stockQty, status, fields, txn, expectedUpdatedAt } = parsed.value
  const hasExpectedUpdatedAt = Boolean(expectedUpdatedAt)
  const now = new Date().toISOString()
  const actor = String(auth.username || auth.full_name || auth.uid || 'system')
  // Ledger attribution must come from the authenticated session, never from
  // a client-supplied Performed_By value.
  if (txn) txn.Performed_By = actor

  const findReplayTxn = async () => {
    if (!txn?.TXN_ID) return { txn: null }
    try {
      const replayTxn = await db
        .prepare('SELECT * FROM stocktransactions WHERE TXN_ID = ?')
        .bind(txn.TXN_ID)
        .first()
      if (!replayTxn) return { txn: null }
      const replayQtyChange = Number(replayTxn.Qty_Change)
      const requestedQtyChange = Number(stockQty) - Number(expectedStock)
      if (
        String(replayTxn.Part_ID || '') !== String(id)
        || String(replayTxn.TXN_Type || '') !== String(txn.TXN_Type || '')
        || !Number.isFinite(replayQtyChange)
        || !Number.isFinite(requestedQtyChange)
        || Math.abs(replayQtyChange - requestedQtyChange) > 1e-9
      ) {
        return { mismatch: true, txn: replayTxn }
      }
      const current = await db.prepare('SELECT * FROM spareparts WHERE id = ?').bind(id).first()
      return { txn: replayTxn, current }
    } catch {
      return { error: true }
    }
  }

  try {
    let existingPart = null
    try {
      existingPart = await db.prepare('SELECT * FROM spareparts WHERE id = ?').bind(id).first()
    } catch {
      return jr(
        { data: null, error: 'ไม่สามารถตรวจสอบเวอร์ชันอะไหล่ได้ชั่วคราว กรุณาลองใหม่อีกครั้ง' },
        503
      )
    }
    if (!existingPart) {
      return jr({ data: null, error: `ไม่พบอะไหล่รหัส ${id} ในระบบ (อาจถูกลบไปแล้ว)` }, 404)
    }
    // Idempotent replay: a lost response must not let the operator apply the
    // same manual movement twice. The client reuses TXN_ID across retries; the
    // UNIQUE business-key index is the race backstop below.
    if (txn?.TXN_ID) {
      const replay = await findReplayTxn()
      if (replay.error) {
        return jr({ data: null, error: 'ไม่สามารถตรวจสอบรายการเคลื่อนไหวซ้ำได้ กรุณาลองใหม่' }, 503)
      }
      if (replay.mismatch) {
        return jr({ data: null, error: 'TXN_ID ถูกใช้กับรายการเคลื่อนไหวอื่นแล้ว' }, 409)
      }
      if (replay.txn) {
        if (!replay.current) {
          return jr({ data: null, error: `ไม่พบอะไหล่รหัส ${id} ในระบบ (อาจถูกลบไปแล้ว)` }, 404)
        }
        return jr({ data: replay.current, replayed: true, txnId: replay.txn?.id || null, error: null }, 200)
      }
    }
    const useCasVersion = Object.prototype.hasOwnProperty.call(existingPart, 'Cas_Version')
    const casToken = useCasVersion ? `${now}_${newRowId()}` : ''

    const fieldEntries = Object.entries(fields)
    const setClauses = ['Stock_Qty = ?', 'Status = ?']
    const binds = [stockQty, status]
    for (const [field, value] of fieldEntries) {
      setClauses.push(`"${field}" = ?`)
      binds.push(value)
    }
    if (useCasVersion) {
      setClauses.push('"Cas_Version" = ?')
      binds.push(casToken)
    }
    const partVersionColumn = useCasVersion ? 'Cas_Version' : 'updated_at'
    const partVersionValue = existingPart?.[partVersionColumn] ?? null
    setClauses.push('updated_at = ?')
    binds.push(now, id, expectedStock, partVersionValue)

    // Single atomic statement: the row only updates when the stock the caller
    // computed from is still the live stock and the row version read above has
    // not moved. A concurrent writer makes this return no row, surfaced as 409.
    const updateSql = `UPDATE spareparts SET ${setClauses.join(', ')} WHERE id = ? AND Stock_Qty = ? AND ${partVersionColumn} IS ?${hasExpectedUpdatedAt ? ' AND updated_at = ?' : ''} RETURNING *`
    const updateBinds = hasExpectedUpdatedAt ? [...binds, expectedUpdatedAt] : binds
    const statements = [
      db
        .prepare(updateSql)
        .bind(...updateBinds),
    ]

    // Follow-up rows commit in the SAME D1 batch as the stock update. They are
    // guarded by the post-UPDATE row state (`Stock_Qty` + `updated_at` written
    // above), so a lost CAS inserts neither an audit row nor a ledger row.
    // We deliberately avoid SQLite `changes()` because D1 does not guarantee it
    // across statements.
    const guardSql = useCasVersion
      ? 'WHERE id = ? AND Stock_Qty = ? AND "Cas_Version" = ?'
      : 'WHERE id = ? AND Stock_Qty = ? AND updated_at = ?'
    const guardBinds = [id, stockQty, useCasVersion ? casToken : now]

    const auditId = newRowId()
    let txnRowId = null
    statements.push(
      db
        .prepare(
          `INSERT INTO auditlogs (id, Module, ActionType, RecordID, FieldName, OldValue, NewValue, User, Comment, created_at)
           SELECT ?, 'STOCK', 'ADJUST', ?, 'Stock_Qty', ?, ?, ?, ?, ?
           FROM spareparts ${guardSql}`
        )
        .bind(
          auditId,
          String(id),
          JSON.stringify({ Qty_Before: expectedStock }),
          JSON.stringify({ Qty_After: stockQty }),
          actor,
          `ปรับสต็อกผ่าน atomic CAS: ${expectedStock} → ${stockQty}`,
          now,
          ...guardBinds
        )
    )

    if (txn) {
      // Callers that pass `txn` MUST NOT create the StockTxn separately: this
      // row is committed atomically with the stock update.
      txnRowId = newRowId()
      const txnCreatedAt = txn.created_at && Number.isFinite(Date.parse(txn.created_at))
        ? new Date(txn.created_at)
        : new Date(now)
      const txnCreatedAtIso = txnCreatedAt.toISOString()
      statements.push(
        db
          .prepare(
            `INSERT INTO stocktransactions (
               id, TXN_ID, TXN_Type, Part_ID, Part_Code, Part_Name_EN,
               Qty_Before, Qty_Change, Qty_After, Unit, Unit_Price,
               Reference, Reference_Type, Location_Store, Performed_By, Note,
               Category, created_at
             )
             SELECT ?, ?, ?, id, Part_Code, COALESCE(Part_Name_EN, Part_Name_TH),
                    ?, ?, ?, Unit, Unit_Price, ?, ?, Location_Store, ?, ?, Category, ?
             FROM spareparts ${guardSql}`
          )
          .bind(
            txnRowId,
            txn.TXN_ID || generateStockTxnId(txnCreatedAt),
            txn.TXN_Type,
            expectedStock,
            stockQty - expectedStock,
            stockQty,
            txn.Reference,
            txn.Reference_Type,
            txn.Performed_By || actor,
            txn.Note,
            txnCreatedAtIso,
            ...guardBinds
          )
      )
    }

    const batchResults = await db.batch(statements)
    const updateRes = Array.isArray(batchResults) ? batchResults[0] : null
    const updated = Array.isArray(updateRes?.results) ? updateRes.results[0] : null

    if (updated) {
      await logRealtimeEvent(db, updated)
      return jr({ data: updated, txnId: txnRowId, error: null }, 200)
    }

    // A same-millisecond loser can still match the winner's post-UPDATE row
    // (`Stock_Qty` + `updated_at`) and insert duplicate follow-up rows. Remove
    // the rows this request generated before returning 409.
    try {
      await db.prepare('DELETE FROM auditlogs WHERE id = ?').bind(auditId).run()
      if (txnRowId) {
        await db.prepare('DELETE FROM stocktransactions WHERE id = ?').bind(txnRowId).run()
      }
    } catch (cleanupErr) {
      console.warn('Stock CAS conflict cleanup warning:', cleanupErr?.message)
    }

    const current = await db.prepare('SELECT * FROM spareparts WHERE id = ?').bind(id).first()
    if (!current) {
      return jr({ data: null, error: `ไม่พบอะไหล่รหัส ${id} ในระบบ (อาจถูกลบไปแล้ว)` }, 404)
    }

    return jr(
      {
        data: null,
        error: 'สต็อกถูกแก้ไขโดยผู้ใช้อื่น กรุณาตรวจสอบจำนวนล่าสุดแล้วลองใหม่',
        current,
      },
      409
    )
  } catch (err) {
    // A concurrent retry with the same TXN_ID can lose the unique-index race:
    // the D1 batch is atomic, so the stock update rolled back. Return the
    // already-committed row instead of a 500 so the client treats it as a
    // replay rather than prompting another attempt. Only the TXN_ID business
    // key qualifies; other constraint failures must stay errors.
    if (
      txn?.TXN_ID
      && /UNIQUE constraint failed: stocktransactions\.TXN_ID/i.test(String(err?.message || err))
    ) {
      const replay = await findReplayTxn()
      if (replay.error) {
        return jr({ data: null, error: 'ไม่สามารถตรวจสอบรายการเคลื่อนไหวซ้ำได้ กรุณาลองใหม่' }, 503)
      }
      if (replay.mismatch) {
        return jr({ data: null, error: 'TXN_ID ถูกใช้กับรายการเคลื่อนไหวอื่นแล้ว' }, 409)
      }
      if (replay.txn && replay.current) {
        return jr({ data: replay.current, replayed: true, txnId: replay.txn?.id || null, error: null }, 200)
      }
      if (replay.txn && !replay.current) {
        return jr({ data: null, error: `ไม่พบอะไหล่รหัส ${id} ในระบบ (อาจถูกลบไปแล้ว)` }, 404)
      }
    }
    const errMsg = String(err?.message || '')
    if (/unique constraint|duplicate/i.test(errMsg) && /part_code|spareparts/i.test(errMsg)) {
      return jr({ data: null, error: 'รหัสอะไหล่นี้มีอยู่ในระบบแล้ว กรุณาตรวจสอบและลองใหม่' }, 409)
    }
    return jr({ data: null, error: errMsg || 'Atomic stock update failed' }, 500)
  }
}
