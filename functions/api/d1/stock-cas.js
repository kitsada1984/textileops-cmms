// functions/api/d1/stock-cas.js
// Cloudflare Pages Function: atomic conditional stock update for spareparts.
// Prevents two clients that read the same stock from both writing a stale value.
// SECURITY: authenticated Bearer token + live role check; no raw SQL from input.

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
  'Part_Name_TH',
  'Part_Name_EN',
  'Category',
  'Unit',
  'Unit_Price',
  'Location_Store',
  'Min_Qty',
  'Supplier',
  'Remark',
])

export async function onRequestOptions(context) {
  return new Response(null, { status: 204, headers: corsHeaders(context?.request) })
}

function parseStockCasBody(body = {}) {
  const id = String(body?.id || '').trim()
  const expectedStock = Number(body?.expectedStock)
  const stockQty = Number(body?.stockQty)
  const status = String(body?.status ?? '').trim()

  if (!id) return { error: 'id is required' }
  if (id.length > MAX_ID_LENGTH) return { error: 'id is too long' }
  if (!Number.isFinite(expectedStock)) return { error: 'expectedStock must be a finite number' }
  if (!Number.isFinite(stockQty) || stockQty < 0) return { error: 'stockQty must be a non-negative number' }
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

  return { value: { id, expectedStock, stockQty, status, fields } }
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

  const parsed = parseStockCasBody(body)
  if (parsed.error) {
    return jr({ data: null, error: parsed.error }, 400)
  }

  const { id, expectedStock, stockQty, status, fields } = parsed.value
  const now = new Date().toISOString()

  try {
    const fieldEntries = Object.entries(fields)
    const setClauses = ['Stock_Qty = ?', 'Status = ?']
    const binds = [stockQty, status]
    for (const [field, value] of fieldEntries) {
      setClauses.push(`"${field}" = ?`)
      binds.push(value)
    }
    setClauses.push('updated_at = ?')
    binds.push(now, id, expectedStock)

    // Single atomic statement: the row only updates when the stock the caller
    // computed from is still the live stock. A concurrent writer makes this
    // return no row, which is surfaced as 409 instead of overwriting.
    const updateRes = await db
      .prepare(
        `UPDATE spareparts SET ${setClauses.join(', ')} WHERE id = ? AND Stock_Qty = ? RETURNING *`
      )
      .bind(...binds)
      .all()
    const updated = Array.isArray(updateRes?.results) ? updateRes.results[0] : null

    if (updated) {
      await logRealtimeEvent(db, updated)
      return jr({ data: updated, error: null }, 200)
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
    return jr({ data: null, error: err?.message || 'Atomic stock update failed' }, 500)
  }
}
