// functions/api/d1/stock-txn-update-multi.js
// Atomic multi-part stock transaction edit. Used when an edit moves stock
// between two spare-part rows (or otherwise touches more than one part).
// D1 batch() is the transaction boundary; the trailing guard inserts abort the
// batch when any stock CAS or the ledger snapshot moved underneath us.

import {
  corsHeaders,
  jsonResponse,
  verifyAuthToken,
  getBearerToken,
  resolveLiveAuthUser,
} from '../_auth.js'
import { hasMenuEditPermission, parseStrictFiniteNumber } from './stock-cas.js'

const MAX_ID_LENGTH = 200
const MAX_PARTS = 5
const PART_FIELDS = new Set([
  'Part_Name_TH', 'Part_Name_EN', 'Category', 'Unit', 'Unit_Price',
  'Location_Store', 'Min_Qty', 'Supplier', 'Remark',
])
const TXN_FIELDS = new Set([
  'TXN_Type', 'Part_ID', 'Part_Code', 'Part_Name_EN', 'Unit', 'Unit_Price',
  'Reference', 'Reference_Type', 'Location_Store', 'Performed_By',
  'Qty_Before', 'Qty_Change', 'Qty_After', 'Note',
  'created_at', 'created_date',
])
const WRITE_MENUS = ['stock', 'spareparts', 'purchasing']
const CREATE_PART_FIELDS = [
  'Part_Code', 'Part_Name_TH', 'Part_Name_EN', 'Category', 'Unit',
  'Unit_Price', 'Location_Store', 'Min_Qty', 'Supplier', 'Remark',
  'Compatible_Machines', 'ImageUrl', 'ImageFingerprint', 'ImageEmbedding',
]

export async function onRequestOptions(context) {
  return new Response(null, { status: 204, headers: corsHeaders(context?.request) })
}

function newId() {
  return crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}_${Math.random().toString(36).slice(2)}`
}

function parsePart(part) {
  if (!part || typeof part !== 'object' || Array.isArray(part)) return { error: 'part must be an object' }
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
  return { value: { id, expectedStock, nextStock, status, fields } }
}

function parseBody(body = {}) {
  const txnId = String(body?.txnId || '').trim()
  if (!txnId || txnId.length > MAX_ID_LENGTH) return { error: 'txnId is required' }
  const rawParts = body?.parts
  if (!Array.isArray(rawParts) || rawParts.length < 1 || rawParts.length > MAX_PARTS) {
    return { error: `parts must contain 1-${MAX_PARTS} entries` }
  }
  const parts = []
  for (const rawPart of rawParts) {
    const parsed = parsePart(rawPart)
    if (parsed.error) return parsed
    if (parts.some((part) => part.id === parsed.value.id)) {
      return { error: `duplicate part id: ${parsed.value.id}` }
    }
    parts.push(parsed.value)
  }
  let createPart = null
  if (body?.createPart !== undefined && body?.createPart !== null) {
    const input = body.createPart
    if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: 'createPart must be an object' }
    const rawPart = input.part && typeof input.part === 'object' && !Array.isArray(input.part) ? input.part : null
    if (!rawPart) return { error: 'createPart.part is required' }
    const part = {}
    for (const key of CREATE_PART_FIELDS) {
      if (rawPart[key] === undefined) continue
      const value = rawPart[key]
      part[key] = value !== null && typeof value === 'object' ? JSON.stringify(value) : value
    }
    const partCode = String(part.Part_Code || '').trim()
    if (!partCode || partCode.length > MAX_ID_LENGTH) return { error: 'createPart.Part_Code is required' }
    part.Part_Code = partCode
    const nextStock = parseStrictFiniteNumber(input.nextStock)
    const status = String(input.status || '').trim()
    if (nextStock === null || nextStock < 0) return { error: 'createPart.nextStock must be non-negative' }
    if (!status || status.length > 50) return { error: 'createPart.status is required' }
    createPart = { part, nextStock, status }
  }
  if (parts.length === 0 || (parts.length < 2 && !createPart)) {
    return { error: createPart ? 'parts must contain at least 1 entry when createPart is used' : `parts must contain 2-${MAX_PARTS} entries` }
  }
  if (parts.length > MAX_PARTS) return { error: `parts must contain 2-${MAX_PARTS} entries` }
  const txnInput = body?.txn && typeof body.txn === 'object' && !Array.isArray(body.txn) ? body.txn : null
  if (!txnInput) return { error: 'txn is required' }
  const txn = {}
  for (const [key, value] of Object.entries(txnInput)) {
    if (!TXN_FIELDS.has(key)) return { error: `Field not allowed in txn: ${key}` }
    if (value !== null && typeof value === 'object') return { error: `Field value must be a primitive in txn: ${key}` }
    txn[key] = value
  }
  if (!txn.TXN_Type) return { error: 'txn.TXN_Type is required' }
  if (!createPart && txn.Part_ID !== undefined && txn.Part_ID !== null && String(txn.Part_ID).trim() !== '') {
    const allowedPartIds = new Set(parts.map((p) => p.id))
    if (!allowedPartIds.has(String(txn.Part_ID).trim())) {
      return { error: 'txn.Part_ID must match one of the updated parts' }
    }
  }
  return { value: { txnId, parts, createPart, txn } }
}

function parseFiniteRecorded(value) {
  if (value === null || value === undefined || value === '') return NaN
  return Number(value)
}

async function logRealtimeEvent(db, table, action, record) {
  try {
    await db.prepare(
      "INSERT INTO _d1_change_log (table_name, action, record_id, data, created_at) VALUES (?, ?, ?, ?, datetime('now'))"
    ).bind(table, action, String(record?.id || ''), JSON.stringify(record || {})).run()
  } catch (err) {
    console.warn('Atomic multi stock txn change log write failed:', err?.message)
  }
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
  const { txnId, parts, createPart, txn } = parsed.value
  const now = new Date().toISOString()
  const casToken = `${now}_${newId()}`

  try {
    const existingTxn = await db.prepare('SELECT * FROM stocktransactions WHERE id = ?').bind(txnId).first()
    if (!existingTxn) return jr({ data: null, error: `ไม่พบรายการเคลื่อนไหว ${txnId}` }, 404)
    if (String(existingTxn.Reference_Type || '').trim().toUpperCase() === 'PO') {
      return jr(
        { data: null, error: 'ไม่อนุญาต: แก้ไขรายการที่มาจากใบสั่งซื้อไม่ได้ กรุณาจัดการผ่านใบสั่งซื้อ' },
        409
      )
    }
    const originalPartId = String(existingTxn.Part_ID || '')
    if (!parts.some((part) => String(part.id) === originalPartId)) {
      return jr({ data: null, error: 'รายการเคลื่อนไหวไม่ได้ผูกกับอะไหล่ในรายการที่แก้ไข' }, 400)
    }

    const liveColumns = new Set(Object.keys(existingTxn))
    const effectiveTxn = {}
    for (const [key, value] of Object.entries(txn)) {
      if (key === 'TXN_Type' || liveColumns.has(key)) effectiveTxn[key] = value
    }

    const previousParts = []
    for (const part of parts) {
      const live = await db.prepare('SELECT * FROM spareparts WHERE id = ?').bind(part.id).first()
      if (!live) return jr({ data: null, error: `ไม่พบอะไหล่รหัส ${part.id}` }, 404)
      previousParts.push(live)
    }

    let createdId = ''
    let createdPartRow = null
    if (createPart) {
      createdId = newId()
      createdPartRow = { id: createdId, ...createPart.part, Stock_Qty: createPart.nextStock, Status: createPart.status }
    }
    const originalPart = previousParts.find((part) => String(part.id) === originalPartId)
    const rawBefore = existingTxn.Qty_Before
    const rawAfter = existingTxn.Qty_After
    const recordedBefore = parseFiniteRecorded(rawBefore)
    const recordedAfter = parseFiniteRecorded(rawAfter)
    const originalLiveStock = Number(originalPart?.Stock_Qty)
    if (
      Number.isFinite(recordedBefore)
      && Number.isFinite(recordedAfter)
      && originalLiveStock === recordedBefore
      && originalLiveStock !== recordedAfter
    ) {
      return jr({
        data: null,
        code: 'AMBIGUOUS_REVERSAL',
        error: 'สต็อกปัจจุบันเท่ากับยอดก่อนทำรายการนี้ จึงยืนยันไม่ได้ว่ารายการนี้ถูกย้อนไปแล้ว กรุณาตรวจสอบก่อนแก้ไข',
      }, 409)
    }

    const txnKeys = Object.keys(effectiveTxn).filter((key) => key !== 'TXN_Type')
    const txnSets = ['TXN_Type = ?', ...txnKeys.map((key) => `"${key}" = ?`)]
    const txnBinds = [effectiveTxn.TXN_Type, ...txnKeys.map((key) => effectiveTxn[key])]

    const statements = []
    const partMeta = []
    for (const part of parts) {
      const live = previousParts.find((row) => String(row.id) === String(part.id))
      const useCasVersion = Object.prototype.hasOwnProperty.call(live, 'Cas_Version')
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
      const versionColumn = useCasVersion ? 'Cas_Version' : 'updated_at'
      const versionValue = live?.[versionColumn] ?? null
      statements.push(
        db.prepare(`UPDATE spareparts SET ${partSets.join(', ')} WHERE id = ? AND Stock_Qty = ? AND ${versionColumn} IS ? RETURNING *`)
          .bind(...partBinds, part.id, part.expectedStock, versionValue)
      )
      partMeta.push({ part, live, useCasVersion })
    }

    if (createdPartRow) {
      const columns = Object.keys(createPart.part)
      const insertSql = `INSERT INTO spareparts (id, ${columns.map((key) => `"${key}"`).join(', ')}, "Stock_Qty", "Status", "updated_at")
        VALUES (?, ${columns.map(() => '?').join(', ')}, ?, ?, ?) RETURNING *`
      statements.push(
        db.prepare(insertSql).bind(
          createdId,
          ...columns.map((key) => createPart.part[key]),
          createPart.nextStock,
          createPart.status,
          now
        )
      )
      // The edited ledger row now belongs to the newly created destination part.
      const existingPartIdIdx = txnSets.indexOf('"Part_ID" = ?')
      if (existingPartIdIdx !== -1) {
        txnSets.splice(existingPartIdIdx, 1)
        txnBinds.splice(existingPartIdIdx, 1)
      }
      txnSets.push('Part_ID = ?')
      txnBinds.push(createdId)
    }
    statements.push(
      db.prepare(`UPDATE stocktransactions SET ${txnSets.join(', ')} WHERE id = ? AND Part_ID = ? AND Qty_Before IS ? AND Qty_After IS ? RETURNING *`)
        .bind(...txnBinds, txnId, originalPartId, rawBefore ?? null, rawAfter ?? null)
    )
    for (const { part, useCasVersion } of partMeta) {
      statements.push(
        db.prepare(
          `INSERT INTO _d1_change_log (table_name, action)
           SELECT NULL, NULL WHERE NOT EXISTS (
             SELECT 1 FROM spareparts WHERE id = ? AND Stock_Qty = ?
               AND ${useCasVersion ? 'Cas_Version' : 'updated_at'} = ?
           )`
        ).bind(part.id, part.nextStock, casToken)
      )
    }
    statements.push(
      db.prepare(
        `INSERT INTO _d1_change_log (table_name, action)
         SELECT NULL, NULL WHERE NOT EXISTS (
           SELECT 1 FROM stocktransactions WHERE id = ?${createdPartRow ? '' : ' AND Part_ID = ?'}
         )`
      ).bind(...(createdPartRow ? [txnId] : [txnId, originalPartId]))
    )

    let batchResults
    try {
      batchResults = await db.batch(statements)
    } catch (err) {
      if (/NOT NULL constraint failed: _d1_change_log/i.test(String(err?.message || ''))) {
        return jr({ data: null, error: 'สต็อกหรือรายการถูกแก้ไขโดยผู้ใช้อื่น กรุณาโหลดใหม่แล้วลองอีกครั้ง' }, 409)
      }
      throw err
    }

    const updatedParts = parts.map((_, index) => batchResults?.[index]?.results?.[0] || null)
    const createdIndex = createdPartRow ? parts.length : -1
    const createdPart = createdPartRow ? (batchResults?.[createdIndex]?.results?.[0] || null) : null
    const txnIndex = parts.length + (createdPartRow ? 1 : 0)
    const updatedTxn = batchResults?.[txnIndex]?.results?.[0] || null
    if (updatedParts.some((row) => !row) || (createdPartRow && !createdPart) || !updatedTxn) {
      return jr({ data: null, error: 'สต็อกหรือรายการถูกแก้ไขโดยผู้ใช้อื่น กรุณาโหลดใหม่แล้วลองอีกครั้ง' }, 409)
    }

    await logRealtimeEvent(db, 'stocktransactions', 'UPDATE', updatedTxn)
    for (const row of updatedParts) await logRealtimeEvent(db, 'spareparts', 'UPDATE', row)
    if (createdPart) await logRealtimeEvent(db, 'spareparts', 'INSERT', createdPart)

    return jr({
      data: updatedParts,
      createdPart,
      previousParts,
      txn: updatedTxn,
      error: null,
    }, 200)
  } catch (err) {
    const msg = String(err?.message || '')
    if (/unique constraint|duplicate/i.test(msg) && /part_code|spareparts/i.test(msg)) {
      return jr({ data: null, error: 'รหัสอะไหล่นี้มีอยู่ในระบบแล้ว กรุณาตรวจสอบและลองใหม่' }, 409)
    }
    return jr({ data: null, error: msg || 'Atomic multi-part stock update failed' }, 500)
  }
}
