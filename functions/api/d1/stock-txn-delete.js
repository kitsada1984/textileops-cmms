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
import { hasMenuDeletePermission, parseStrictFiniteNumber } from './stock-cas.js'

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
  const expectedStock = parseStrictFiniteNumber(part.expectedStock)
  const nextStock = parseStrictFiniteNumber(part.nextStock)
  const status = String(part.status || '').trim()
  if (!id || id.length > MAX_ID_LENGTH) return { error: 'part.id is required' }
  // A negative nextStock is allowed through validation because the server may
  // skip the stock update entirely for an already-reversed orphan. The
  // non-orphan path still rejects it below.
  if (expectedStock === null || nextStock === null) {
    return { error: 'part stock values must be finite' }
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

  const mode = body?.mode === 'skip' || body?.mode === 'reverse' ? body.mode : null
  if (body?.mode !== undefined && body?.mode !== null && mode === null) {
    return { error: 'mode must be "skip" or "reverse"' }
  }

  return { value: { txnId, mode, part: { id, expectedStock, nextStock, status, fields } } }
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
  if (!hasMenuDeletePermission(auth, WRITE_MENUS)) {
    return jr({ data: null, error: 'Forbidden: stock delete permission required' }, 403)
  }

  const parsed = parseBody(body)
  if (parsed.error) return jr({ data: null, error: parsed.error }, 400)
  const { txnId, mode, part } = parsed.value
  const now = new Date().toISOString()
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
        { data: null, error: 'ไม่อนุญาต: ลบรายการที่มาจากใบสั่งซื้อไม่ได้ กรุณาจัดการผ่านใบสั่งซื้อ' },
        409
      )
    }

    const previousPart = await db.prepare('SELECT * FROM spareparts WHERE id = ?').bind(part.id).first()
    if (!previousPart) return jr({ data: null, error: `ไม่พบอะไหล่รหัส ${part.id}` }, 404)

    // A live balance that differs from the row's post-transaction balance is
    // ambiguous: the row may still be applied (later movements changed stock)
    // or may already have been reversed by a crashed legacy delete. Only an
    // explicit user choice ('skip' or 'reverse') may proceed.
    const rawAfter = existingTxn.Qty_After
    const recordedAfter = rawAfter === null || rawAfter === undefined || rawAfter === ''
      ? NaN : Number(rawAfter)
    const liveStock = Number(previousPart.Stock_Qty)
    const ambiguous = Number.isFinite(recordedAfter) && liveStock !== recordedAfter

    if (mode === 'skip' && !ambiguous) {
      return jr({
        data: null,
        error: 'ข้ามการปรับสต็อกได้เฉพาะรายการที่ยอดกำกวมเท่านั้น',
      }, 400)
    }
    if (ambiguous && mode === null) {
      return jr({
        data: null,
        code: 'AMBIGUOUS_REVERSAL',
        error: 'สต็อกปัจจุบันเท่ากับยอดก่อนทำรายการนี้ จึงยืนยันไม่ได้ว่ารายการนี้ถูกย้อนไปแล้ว กรุณาเลือกวิธีดำเนินการ',
      }, 409)
    }

    const skipStock = mode === 'skip'
    const recordedBefore = Number(existingTxn.Qty_Before)
    const normalApplied = Number.isFinite(recordedAfter) && liveStock === recordedAfter
    const expectedMatchesLive = Number(part.expectedStock) === liveStock
    if (
      !skipStock
      && mode !== 'reverse'
      && normalApplied
      && expectedMatchesLive
      && Number.isFinite(recordedBefore)
      && Math.abs(Number(part.nextStock) - recordedBefore) > 1e-9
    ) {
      return jr(
        { data: null, error: 'ยอดสต็อกที่จะคืนไม่ตรงกับรายการเคลื่อนไหวเดิม กรุณาโหลดใหม่แล้วลองอีกครั้ง' },
        409
      )
    }
    // A4 / D2: in `reverse` mode, verify the client's nextStock against the exact
    // ledger reversal delta so delete-only callers cannot set arbitrary stock,
    // including legacy rows missing Qty_Before/Qty_After.
    if (!skipStock && mode === 'reverse' && expectedMatchesLive) {
      let expectedReversed = null
      if (Number.isFinite(recordedBefore) && Number.isFinite(recordedAfter)) {
        expectedReversed = liveStock - (recordedAfter - recordedBefore)
      } else {
        const rawChange = Number(existingTxn.Qty_Change)
        const txnType = String(existingTxn.TXN_Type || '').trim().toUpperCase()
        if (Number.isFinite(rawChange) && ['IN', 'RECEIVE', 'RETURN', 'OUT', 'ISSUE', 'WITHDRAW'].includes(txnType)) {
          const signedDelta = ['OUT', 'ISSUE', 'WITHDRAW'].includes(txnType)
            ? -Math.abs(rawChange)
            : Math.abs(rawChange)
          expectedReversed = liveStock - signedDelta
        }
      }
      if (expectedReversed === null || Math.abs(Number(part.nextStock) - expectedReversed) > 1e-9) {
        return jr(
          { data: null, error: 'ยอดสต็อกที่จะคืนไม่ตรงกับรายการเคลื่อนไหวเดิม กรุณาโหลดใหม่แล้วลองอีกครั้ง' },
          409
        )
      }
    }
    if (!skipStock && part.nextStock < 0) {
      const required = part.expectedStock - part.nextStock
      return jr({
        data: null,
        error: `สต็อกไม่เพียงพอ (คงเหลือ ${previousPart.Stock_Qty}, ต้องการลด ${required})`,
      }, 400)
    }

    // Prefer the dedicated Cas_Version column so `updated_at` stays a real ISO
    // timestamp for documents/exports. Older schemas without the column fall
    // back to the request-unique token in `updated_at`.
    const useCasVersion = Object.prototype.hasOwnProperty.call(previousPart, 'Cas_Version')
    const partVersionColumn = useCasVersion ? 'Cas_Version' : 'updated_at'
    const partVersionValue = previousPart?.[partVersionColumn] ?? null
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

    const statements = []
    if (!skipStock) {
      statements.push(
        db.prepare(`UPDATE spareparts SET ${partSets.join(', ')} WHERE id = ? AND Stock_Qty = ? AND ${partVersionColumn} IS ? RETURNING *`)
          .bind(...partBinds, part.id, part.expectedStock, partVersionValue)
      )
    }
    // Abort before the DELETE when the row vanished or moved to another part
    // after the initial read; otherwise the batch could reverse stock for a
    // row some other writer already deleted.
    statements.push(
      db.prepare(
        `INSERT INTO _d1_change_log (table_name, action)
         SELECT NULL, NULL WHERE NOT EXISTS (
           SELECT 1 FROM stocktransactions WHERE id = ? AND Part_ID = ?
         )`
      ).bind(txnId, part.id)
    )
    statements.push(
      db.prepare('DELETE FROM stocktransactions WHERE id = ? AND Part_ID = ? RETURNING *')
        .bind(txnId, part.id)
    )
    if (!skipStock) {
      // Roll the whole batch back when the stock CAS lost a race.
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
    // Roll the whole batch back when the ledger row survived the delete.
    statements.push(
      db.prepare(
        `INSERT INTO _d1_change_log (table_name, action)
         SELECT NULL, NULL WHERE EXISTS (
           SELECT 1 FROM stocktransactions WHERE id = ?
         )`
      ).bind(txnId)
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

    const deletedIndex = skipStock ? 1 : 2
    const updatedPart = skipStock ? { ...previousPart } : (batchResults?.[0]?.results?.[0] || null)
    const deletedTxn = batchResults?.[deletedIndex]?.results?.[0] || null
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
        JSON.stringify({ stockAfter: skipStock ? previousPart.Stock_Qty : part.nextStock }),
        String(auth.username || auth.full_name || auth.uid || 'system'),
        skipStock
          ? 'ลบรายการที่ถูกย้อนสต็อกไปแล้วแบบ atomic (ไม่ปรับสต็อกซ้ำ)'
          : 'ลบรายการเคลื่อนไหวและย้อนสต็อกแบบ atomic',
        now
      ).run()
    } catch {}

    if (!skipStock) await logRealtimeEvent(db, 'spareparts', 'UPDATE', updatedPart)
    await logRealtimeEvent(db, 'stocktransactions', 'DELETE', deletedTxn)

    return jr({
      data: updatedPart,
      previousPart,
      txn: deletedTxn,
      stockApplied: !skipStock,
      error: null,
    }, 200)
  } catch (err) {
    return jr({ data: null, error: err?.message || 'Atomic stock txn delete failed' }, 500)
  }
}
