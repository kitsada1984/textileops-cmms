// functions/api/d1/stock-part-create.js
// Atomic creation of a spare part with its opening stock + ledger entry.
// The part insert and ledger insert share one D1 batch, so a crash cannot leave
// a zero-stock part behind between two client requests.

import {
  corsHeaders,
  jsonResponse,
  verifyAuthToken,
  getBearerToken,
  resolveLiveAuthUser,
} from '../_auth.js'
import { hasMenuWritePermission, parseStrictFiniteNumber } from './stock-cas.js'

const MAX_ID_LENGTH = 200
const MAX_TEXT_LENGTH = 5000
const PART_FIELDS = [
  'Part_Code', 'Part_Name_TH', 'Part_Name_EN', 'Category', 'Unit',
  'Unit_Price', 'Location_Store', 'Min_Qty', 'Supplier', 'Remark',
  'Compatible_Machines', 'ImageUrl', 'ImageFingerprint', 'ImageEmbedding',
]
const TXN_FIELDS = new Set([
  'TXN_ID', 'TXN_Type', 'Reference', 'Reference_Type', 'Note',
  'Performed_By', 'created_at',
])
const WRITE_MENUS = ['spareparts', 'stock', 'purchasing']

export async function onRequestOptions(context) {
  return new Response(null, { status: 204, headers: corsHeaders(context?.request) })
}

function newId() {
  return crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}_${Math.random().toString(36).slice(2)}`
}

function parseBody(body = {}) {
  const partInput = body?.part && typeof body.part === 'object' && !Array.isArray(body.part) ? body.part : null
  if (!partInput) return { error: 'part is required' }
  const part = {}
  for (const key of PART_FIELDS) {
    if (partInput[key] === undefined) continue
    const value = partInput[key]
    if (value !== null && typeof value === 'object') {
      part[key] = Array.isArray(value) ? JSON.stringify(value) : JSON.stringify(value)
    } else {
      part[key] = value
    }
  }
  const partCode = String(part.Part_Code || '').trim()
  if (!partCode || partCode.length > MAX_ID_LENGTH) return { error: 'part.Part_Code is required' }
  part.Part_Code = partCode
  for (const [key, value] of Object.entries(part)) {
    if (typeof value === 'string' && value.length > MAX_TEXT_LENGTH) {
      return { error: `part.${key} is too long` }
    }
  }
  const nextStock = parseStrictFiniteNumber(body?.nextStock)
  if (nextStock === null || nextStock < 0) return { error: 'nextStock must be a non-negative number' }
  const status = String(body?.status || '').trim()
  if (!status || status.length > 50) return { error: 'status is required' }

  const txnInput = body?.txn && typeof body.txn === 'object' && !Array.isArray(body.txn) ? body.txn : null
  if (!txnInput) return { error: 'txn is required' }
  const txn = {}
  for (const [key, value] of Object.entries(txnInput)) {
    if (!TXN_FIELDS.has(key)) return { error: `Field not allowed in txn: ${key}` }
    if (value !== null && typeof value === 'object') return { error: `Field value must be a primitive in txn: ${key}` }
    txn[key] = value
  }
  if (!txn.TXN_Type) return { error: 'txn.TXN_Type is required' }
  return { value: { part, nextStock, status, txn } }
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
  const { part, nextStock, status, txn } = parsed.value
  const partId = newId()
  const txnRowId = newId()
  const txnId = String(txn.TXN_ID || '').trim() || `SM-${Date.now()}-${txnRowId.slice(0, 8)}`
  const now = new Date().toISOString()
  const actor = String(auth.username || auth.full_name || auth.uid || 'system')

  // Idempotent replay: the client reuses TXN_ID after a lost response. If the
  // ledger row already points at a live part with the same code, return the
  // committed row instead of inserting a duplicate part.
  try {
    const existingTxn = await db.prepare(
      'SELECT * FROM stocktransactions WHERE TXN_ID = ? ORDER BY created_at DESC LIMIT 1'
    ).bind(txnId).first()
    if (existingTxn) {
      const existingPart = await db.prepare('SELECT * FROM spareparts WHERE id = ?')
        .bind(existingTxn.Part_ID).first()
      const sameCode = String(existingTxn.Part_Code || '') === String(part.Part_Code || '')
      const sameType = !txn?.TXN_Type || !existingTxn.TXN_Type || String(existingTxn.TXN_Type) === String(txn.TXN_Type)
      const sameQty = existingTxn.Qty_After == null || !Number.isFinite(Number(existingTxn.Qty_After)) || Number(existingTxn.Qty_After) === Number(nextStock)
      const sameLocation = !existingPart?.Location_Store || !part.Location_Store || String(existingPart.Location_Store) === String(part.Location_Store)
      if (existingPart && sameCode && sameType && sameQty && sameLocation) {
        return jr({ data: existingPart, txnId: existingTxn.id, replayed: true, error: null }, 200)
      }
      return jr(
        { data: null, error: 'รหัส TXN_ID นี้ถูกใช้กับรายการสร้างอะไหล่อื่นแล้ว กรุณาลองใหม่อีกครั้ง' },
        409
      )
    }
  } catch (err) {
    console.warn('Stock part create replay lookup failed:', err?.message)
  }

  const columns = Object.keys(part)
  const placeholders = columns.map(() => '?').join(', ')
  const insertPartSql = `INSERT INTO spareparts (id, ${columns.map((key) => `"${key}"`).join(', ')}, "Stock_Qty", "Status", "updated_at")
    VALUES (?, ${placeholders}, ?, ?, ?) RETURNING *`
  const partBinds = [partId, ...columns.map((key) => part[key]), nextStock, status, now]

  const insertTxnSql = `INSERT INTO stocktransactions
    (id, TXN_ID, TXN_Type, Part_ID, Part_Code, Part_Name_EN, Qty_Before, Qty_Change, Qty_After, Unit, Unit_Price, Reference, Reference_Type, Location_Store, Performed_By, Note, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  const txnBinds = [
    txnRowId,
    txnId,
    txn.TXN_Type,
    partId,
    part.Part_Code,
    part.Part_Name_EN || part.Part_Name_TH || '',
    nextStock,
    nextStock,
    part.Unit || '',
    part.Unit_Price || 0,
    txn.Reference || '',
    txn.Reference_Type || 'MANUAL',
    part.Location_Store || '',
    actor,
    txn.Note || '',
    txn.created_at || now,
  ]

  try {
    const results = await db.batch([
      db.prepare(insertPartSql).bind(...partBinds),
      db.prepare(insertTxnSql).bind(...txnBinds),
    ])
    const created = results?.[0]?.results?.[0] || null
    const ledger = results?.[1]?.results?.[0] || null
    if (!created || !ledger) {
      return jr({ data: null, error: 'สร้างอะไหล่และรายการสต็อกไม่สำเร็จ กรุณาลองใหม่' }, 409)
    }
    try {
      await db.prepare(
        "INSERT INTO _d1_change_log (table_name, action, record_id, data, created_at) VALUES ('spareparts', 'INSERT', ?, ?, datetime('now'))"
      ).bind(partId, JSON.stringify(created)).run()
    } catch {}
    return jr({ data: created, txnId: txnRowId, error: null }, 200)
  } catch (err) {
    const message = String(err?.message || err)
    if (/UNIQUE constraint failed/i.test(message)) {
      return jr({ data: null, error: 'รหัสอะไหล่ซ้ำในคลังนี้ กรุณาตรวจสอบข้อมูล' }, 409)
    }
    return jr({ data: null, error: message || 'Atomic part create failed' }, 500)
  }
}
