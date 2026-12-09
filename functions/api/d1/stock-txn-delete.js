// functions/api/d1/stock-txn-delete.js
// Cloudflare Pages Function: atomically reverse a sparepart balance and delete
// its StockTxn ledger row in one D1 batch. Used by StockMovement deletes so a
// crash can never leave the stock reversed while the ledger row survives.
//
// D1 `batch()` runs as one transaction: if any statement fails the whole batch
// is rolled back. The last two statements are conditional inserts into the
// existing `_d1_change_log` table that bind NULL into NOT NULL columns, so a
// lost stock CAS or a still-present ledger row aborts the batch and returns 409.

import {
  corsHeaders,
  jsonResponse,
  verifyAuthToken,
  getBearerToken,
  resolveLiveAuthUser,
} from '../_auth.js'
import { hasMenuWritePermission } from './stock-cas.js'

const MAX_ID_LENGTH = 200
const PART_FIELDS = new Set([
  'Part_Name_TH', 'Part_Name_EN', 'Category', 'Unit', 'Unit_Price',
  'Location_Store', 'Min_Qty', 'Supplier', 'Remark',
])
const WRITE_MENUS = ['stock', 'spareparts', 'purchasing']

export async function onRequestOptions(context) {
  return new Response(null, { status: 204, headers: corsHeaders(context?.request) })
}

function newId() {
  return crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}_${Math.random().toString(36).slice(2)}`
}

async function logRealtimeEvent(db, table, action, record) {
  try {
    await db.prepare(
      "INSERT INTO _d1_change_log (table_name, action, record_id, data, created_at) VALUES (?, ?, ?, ?, datetime('now'))"
    ).bind(table, action, String(record?.id || ''), JSON.stringify(record || {})).run()
  } catch (err) {
    console.warn('Atomic stock txn change log write failed:', err?.message)
  }
}

function parseBody(body = {}) {
  const txnId = String(body?.txnId || '').trim()
  if (!txnId || txnId.length > MAX_ID_LENGTH) return { error: 'txnId is required' }
  const part = body?.part && typeof body.part === 'object' && !Array.isArray(body.part) ? body.part : null
  if (!part) return { error: 'part is required' }
  const id = String(part.id || '').trim()
  const expectedStock = Number(part.expectedStock)
  const nextStock = Number(part.nextStock)
  const status = String(part.status || '').trim()
  if (!id || id.length > MAX_ID_LENGTH) return { error: 'part.id is required' }
  if (!Number.isFinite(expectedStock) || !Number.isFinite(nextStock) || nextStock < 0) {
    return { error: 'part stock values must be finite and non-negative' }
  }
  if (!status || status.length > 50) return { error: 'part.status is required' }

  const fields = {}
  if (part.fields !== undefined && part.fields !== null) {
    if (typeof part.fields !== 'object' || Array.isArray(part.fields)) return { error: 'part.fields must be an object' }
    for (const [key, value] of Object.entries(part.fields)) {
      if (!PART_FIELDS.has(key)) return { error: `Field not allowed: ${key}` }
      if (value !== null && typeof value === 'object') return { error: `Field value must be a primitive: ${key}` }
      fields[key] = value
    }
  }

  return { value: { txnId, part: { id, expectedStock, nextStock, status, fields } } }
}

export async function onRequestPost(context) {
  const { request, env } = context
  const db = env?.DB || env?.textileops_db
  const jr = (data, status) => jsonResponse(data, status, request)
  if (!db) return jr({ data: null, error: 'D1 Database binding (DB) not configured' }, 500)

  let body
  try {
    body = await request.json()
  } catch (err) {
    return jr({ data: null, error: 'Invalid JSON body: ' + err.message }, 400)
  }

  const auth = await resolveLiveAuthUser(db, await verifyAuthToken(env, getBearerToken(request)))
  if (!auth || auth._inactive) return jr({ data: null, error: 'Unauthorized: missing, invalid, or inactive token' }, 401)
  if (auth.role === 'viewer') return jr({ data: null, error: 'Forbidden: view-only account' }, 403)
  if (!hasMenuWritePermission(auth, WRITE_MENUS)) {
    return jr({ data: null, error: 'Forbidden: stock write permission required' }, 403)
  }

  const parsed = parseBody(body)
  if (parsed.error) return jr({ data: null, error: parsed.error }, 400)
  const { txnId, part } = parsed.value
  const now = new Date().toISOString()
  const updatedAtToken = `${now}_${newId()}`

  try {
    const existingTxn = await db
      .prepare('SELECT * FROM stocktransactions WHERE id = ?')
      .bind(txnId)
      .first()
    if (!existingTxn) return jr({ data: null, error: `ไม่พบรายการเคลื่อนไหว ${txnId}` }, 404)
    if (String(existingTxn.Part_ID || '') !== String(part.id)) {
      return jr({ data: null, error: 'รายการเคลื่อนไหวไม่ได้ผูกกับอะไหล่นี้' }, 400)
    }

    const previousPart = await db.prepare('SELECT * FROM spareparts WHERE id = ?').bind(part.id).first()
    if (!previousPart) return jr({ data: null, error: `ไม่พบอะไหล่รหัส ${part.id}` }, 404)

    const partSets = ['Stock_Qty = ?', 'Status = ?']
    const partBinds = [part.nextStock, part.status]
    for (const [key, value] of Object.entries(part.fields)) {
      partSets.push(`"${key}" = ?`)
      partBinds.push(value)
    }
    partSets.push('updated_at = ?')

    const statements = [
      db.prepare(`UPDATE spareparts SET ${partSets.join(', ')} WHERE id = ? AND Stock_Qty = ? RETURNING *`)
        .bind(...partBinds, updatedAtToken, part.id, part.expectedStock),
      db.prepare('DELETE FROM stocktransactions WHERE id = ? AND Part_ID = ? RETURNING *')
        .bind(txnId, part.id),
      // Roll the whole batch back when the stock CAS lost a race.
      db.prepare(
        `INSERT INTO _d1_change_log (table_name, action)
         SELECT NULL, NULL WHERE NOT EXISTS (
           SELECT 1 FROM spareparts WHERE id = ? AND Stock_Qty = ? AND updated_at = ?
         )`
      ).bind(part.id, part.nextStock, updatedAtToken),
      // Roll the whole batch back when the ledger row survived the delete.
      db.prepare(
        `INSERT INTO _d1_change_log (table_name, action)
         SELECT NULL, NULL WHERE EXISTS (
           SELECT 1 FROM stocktransactions WHERE id = ? AND Part_ID = ?
         )`
      ).bind(txnId, part.id),
    ]

    let batchResults
    try {
      batchResults = await db.batch(statements)
    } catch (err) {
      if (/NOT NULL constraint failed: _d1_change_log/i.test(String(err?.message || ''))) {
        return jr({ data: null, error: 'สต็อกหรือรายการถูกแก้ไขโดยผู้ใช้อื่น กรุณาโหลดใหม่แล้วลองอีกครั้ง' }, 409)
      }
      throw err
    }

    const updatedPart = batchResults?.[0]?.results?.[0] || null
    const deletedTxn = batchResults?.[1]?.results?.[0] || null
    if (!updatedPart || !deletedTxn) {
      return jr({ data: null, error: 'สต็อกหรือรายการถูกแก้ไขโดยผู้ใช้อื่น กรุณาโหลดใหม่แล้วลองอีกครั้ง' }, 409)
    }

    // Audit in a separate best-effort write; the stock+ledger batch is already
    // committed atomically above.
    try {
      await db.prepare(
        `INSERT INTO auditlogs (id, Module, ActionType, RecordID, FieldName, OldValue, NewValue, User, Comment, created_at)
         VALUES (?, 'STOCK', 'DELETE_TXN', ?, 'TXN', ?, ?, ?, ?, ?)`
      ).bind(
        newId(),
        String(txnId),
        JSON.stringify({ stockBefore: part.expectedStock }),
        JSON.stringify({ stockAfter: part.nextStock }),
        String(auth.username || auth.full_name || auth.uid || 'system'),
        'ลบรายการเคลื่อนไหวและย้อนสต็อกแบบ atomic',
        now
      ).run()
    } catch {}

    await logRealtimeEvent(db, 'spareparts', 'UPDATE', updatedPart)
    await logRealtimeEvent(db, 'stocktransactions', 'DELETE', deletedTxn)

    return jr({ data: updatedPart, previousPart, txn: deletedTxn, error: null }, 200)
  } catch (err) {
    return jr({ data: null, error: err?.message || 'Atomic stock txn delete failed' }, 500)
  }
}
