// functions/api/d1/stock-txn-update.js
// Cloudflare Pages Function: atomically update a sparepart balance and its
// StockTxn ledger row in one D1 batch. Used by StockMovement edits so a crash
// cannot leave stock and the ledger out of sync.
//
// D1 `batch()` runs as one transaction: if any statement fails the whole batch
// is rolled back. SQLite has no "abort" statement, so the last two statements
// are conditional inserts into the existing `_d1_change_log` table that bind
// NULL into NOT NULL columns. They only insert when the stock CAS or the txn
// update matched nothing, which rolls everything back and surfaces a 409.

import {
  corsHeaders,
  jsonResponse,
  verifyAuthToken,
  getBearerToken,
  resolveLiveAuthUser,
} from '../_auth.js'
import { hasMenuEditPermission, parseStrictFiniteNumber } from './stock-cas.js'

const MAX_ID_LENGTH = 200
const PART_FIELDS = new Set([
  'Part_Name_TH', 'Part_Name_EN', 'Category', 'Unit', 'Unit_Price',
  'Location_Store', 'Min_Qty', 'Supplier', 'Remark',
])
// Columns that exist on the D1 `stocktransactions` table. `created_date` is a
// Supabase-era field; it is kept here and dropped at runtime when the live D1
// schema does not have it, mirroring the client schema-retry behavior.
const TXN_FIELDS = new Set([
  'TXN_Type', 'Part_Code', 'Part_Name_EN', 'Unit', 'Unit_Price',
  'Reference', 'Reference_Type', 'Location_Store', 'Performed_By',
  'Qty_Before', 'Qty_Change', 'Qty_After', 'Note',
  'created_at', 'created_date',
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
  const expectedStock = parseStrictFiniteNumber(part.expectedStock)
  const nextStock = parseStrictFiniteNumber(part.nextStock)
  const status = String(part.status || '').trim()
  if (!id || id.length > MAX_ID_LENGTH) return { error: 'part.id is required' }
  if (expectedStock === null || nextStock === null || nextStock < 0) {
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

  const txnInput = body?.txn && typeof body.txn === 'object' && !Array.isArray(body.txn) ? body.txn : null
  if (!txnInput) return { error: 'txn is required' }
  const txn = {}
  for (const [key, value] of Object.entries(txnInput)) {
    if (!TXN_FIELDS.has(key)) return { error: `Field not allowed in txn: ${key}` }
    if (value !== null && typeof value === 'object') return { error: `Field value must be a primitive in txn: ${key}` }
    txn[key] = value
  }
  if (!txn.TXN_Type) return { error: 'txn.TXN_Type is required' }

  return { value: { txnId, part: { id, expectedStock, nextStock, status, fields }, txn } }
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
  if (!hasMenuEditPermission(auth, WRITE_MENUS)) {
    return jr({ data: null, error: 'Forbidden: stock edit permission required' }, 403)
  }

  const parsed = parseBody(body)
  if (parsed.error) return jr({ data: null, error: parsed.error }, 400)
  const { txnId, part, txn } = parsed.value
  const now = new Date().toISOString()
  // Each write stamps a request-unique CAS token. Using only a millisecond
  // timestamp lets a same-millisecond loser match the winner's post-UPDATE row
  // in the guard below and commit its ledger patch while returning 409.
  const casToken = `${now}_${newId()}`

  try {
    const existingTxn = await db
      .prepare('SELECT * FROM stocktransactions WHERE id = ?')
      .bind(txnId)
      .first()
    if (!existingTxn) return jr({ data: null, error: `ไม่พบรายการเคลื่อนไหว ${txnId}` }, 404)
    if (String(existingTxn.Part_ID || '') !== String(part.id)) {
      return jr({ data: null, error: 'รายการเคลื่อนไหวไม่ได้ผูกกับอะไหล่นี้' }, 400)
    }
    if (String(existingTxn.Reference_Type || '').trim().toUpperCase() === 'PO') {
      return jr(
        { data: null, error: 'ไม่อนุญาต: แก้ไขรายการที่มาจากใบสั่งซื้อไม่ได้ กรุณาจัดการผ่านใบสั่งซื้อ' },
        409
      )
    }

    // Only update columns that exist in the live D1 schema. This keeps the
    // endpoint working on the current schema and on deployments that still
    // carry Supabase-era columns (e.g. created_date).
    const liveColumns = new Set(Object.keys(existingTxn))
    const effectiveTxn = {}
    for (const [key, value] of Object.entries(txn)) {
      if (key === 'TXN_Type' || liveColumns.has(key)) effectiveTxn[key] = value
    }

    const previousPart = await db.prepare('SELECT * FROM spareparts WHERE id = ?').bind(part.id).first()
    if (!previousPart) return jr({ data: null, error: `ไม่พบอะไหล่รหัส ${part.id}` }, 404)

    // A live balance equal to the row's pre-transaction balance is ambiguous:
    // the row may have been reversed by a crashed legacy delete, or later
    // movements may simply have returned the balance. Without an explicit
    // historical marker the server refuses to guess.
    const rawBefore = existingTxn.Qty_Before
    const rawAfter = existingTxn.Qty_After
    const recordedBefore = rawBefore === null || rawBefore === undefined || rawBefore === ''
      ? NaN : Number(rawBefore)
    const recordedAfter = rawAfter === null || rawAfter === undefined || rawAfter === ''
      ? NaN : Number(rawAfter)
    const liveStock = Number(previousPart.Stock_Qty)
    if (
      Number.isFinite(recordedBefore) &&
      Number.isFinite(recordedAfter) &&
      liveStock === recordedBefore &&
      liveStock !== recordedAfter
    ) {
      return jr({
        data: null,
        code: 'AMBIGUOUS_REVERSAL',
        error: 'สต็อกปัจจุบันเท่ากับยอดก่อนทำรายการนี้ จึงยืนยันไม่ได้ว่ารายการนี้ถูกย้อนไปแล้ว กรุณาตรวจสอบก่อนแก้ไข',
      }, 409)
    }

    // Prefer the dedicated Cas_Version column so `updated_at` stays a real ISO
    // timestamp for documents/exports. Older schemas without the column fall
    // back to the request-unique token in `updated_at`.
    const useCasVersion = Object.prototype.hasOwnProperty.call(previousPart, 'Cas_Version')
    const partSets = ['Stock_Qty = ?', 'Status = ?']
    const partBinds = [part.nextStock, part.status]
    for (const [key, value] of Object.entries(part.fields)) {
      partSets.push(`"${key}" = ?`)
      partBinds.push(value)
    }
    if (useCasVersion) {
      partSets.push('Cas_Version = ?', 'updated_at = ?')
      partBinds.push(casToken, now)
    } else {
      partSets.push('updated_at = ?')
      partBinds.push(casToken)
    }

    const txnKeys = Object.keys(effectiveTxn).filter((key) => {
      if (key === 'TXN_Type') return false
      if (part.expectedStock === part.nextStock && (key === 'Qty_Before' || key === 'Qty_Change' || key === 'Qty_After')) {
        return false
      }
      return true
    })
    const txnSets = ['TXN_Type = ?', ...txnKeys.map((key) => `"${key}" = ?`)]
    const txnBinds = [effectiveTxn.TXN_Type, ...txnKeys.map((key) => effectiveTxn[key])]

    const partVersionColumn = useCasVersion ? 'Cas_Version' : 'updated_at'
    const partVersionValue = previousPart?.[partVersionColumn] ?? null
    const statements = [
      db.prepare(`UPDATE spareparts SET ${partSets.join(', ')} WHERE id = ? AND Stock_Qty = ? AND ${partVersionColumn} IS ? RETURNING *`)
        .bind(...partBinds, part.id, part.expectedStock, partVersionValue),
      db.prepare(`UPDATE stocktransactions SET ${txnSets.join(', ')} WHERE id = ? AND Part_ID = ? AND Qty_Before IS ? AND Qty_After IS ? RETURNING *`)
        .bind(...txnBinds, txnId, part.id, rawBefore ?? null, rawAfter ?? null),
      // Roll the whole batch back when the stock CAS lost a race.
      db.prepare(
        `INSERT INTO _d1_change_log (table_name, action)
         SELECT NULL, NULL WHERE NOT EXISTS (
           SELECT 1 FROM spareparts WHERE id = ? AND Stock_Qty = ?
             AND ${useCasVersion ? 'Cas_Version' : 'updated_at'} = ?
         )`
      ).bind(part.id, part.nextStock, casToken),
      // Roll the whole batch back when the ledger row disappeared mid-edit.
      db.prepare(
        `INSERT INTO _d1_change_log (table_name, action)
         SELECT NULL, NULL WHERE NOT EXISTS (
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
    const updatedTxn = batchResults?.[1]?.results?.[0] || null
    if (!updatedPart || !updatedTxn) {
      return jr({ data: null, error: 'สต็อกหรือรายการถูกแก้ไขโดยผู้ใช้อื่น กรุณาโหลดใหม่แล้วลองอีกครั้ง' }, 409)
    }

    // Audit in a separate best-effort write; the stock+ledger batch is already
    // committed atomically above.
    try {
      await db.prepare(
        `INSERT INTO auditlogs (id, Module, ActionType, RecordID, FieldName, OldValue, NewValue, User, Comment, created_at)
         VALUES (?, 'STOCK', 'UPDATE_TXN', ?, 'TXN', ?, ?, ?, ?, ?)`
      ).bind(
        newId(),
        String(txnId),
        JSON.stringify({ stockBefore: part.expectedStock }),
        JSON.stringify({ stockAfter: part.nextStock }),
        String(auth.username || auth.full_name || auth.uid || 'system'),
        'แก้ไขรายการเคลื่อนไหวและสต็อกแบบ atomic',
        now
      ).run()
    } catch {}

    await logRealtimeEvent(db, 'spareparts', 'UPDATE', updatedPart)
    await logRealtimeEvent(db, 'stocktransactions', 'UPDATE', updatedTxn)

    return jr({ data: updatedPart, previousPart, txn: updatedTxn, error: null }, 200)
  } catch (err) {
    return jr({ data: null, error: err?.message || 'Atomic stock txn update failed' }, 500)
  }
}
