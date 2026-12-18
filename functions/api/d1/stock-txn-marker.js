// functions/api/d1/stock-txn-marker.js
// A3: dedicated endpoint for the only generic-looking ledger writes the app
// still needs — linking/detaching the Part_ID recovery marker and deleting a
// marker whose stock move was already reversed (or never applied).
//
// The generic query API rejects every stocktransactions update/delete. This
// endpoint re-checks safety against live stock in the same SQL statement so a
// concurrent movement can never be silently unlinked or deleted.

import {
  corsHeaders,
  jsonResponse,
  verifyAuthToken,
  getBearerToken,
  resolveLiveAuthUser,
} from '../_auth.js'
import { hasMenuDeletePermission, hasMenuEditPermission } from './stock-cas.js'

const MAX_ID_LENGTH = 200
const WRITE_MENUS = ['stock', 'spareparts', 'purchasing']

export async function onRequestOptions(context) {
  return new Response(null, { status: 204, headers: corsHeaders(context?.request) })
}

async function logRealtimeEvent(db, action, record) {
  try {
    await db.prepare(
      "INSERT INTO _d1_change_log (table_name, action, record_id, data, created_at) VALUES (?, ?, ?, ?, datetime('now'))"
    ).bind('stocktransactions', action, String(record?.id || ''), JSON.stringify(record || {})).run()
  } catch (err) {
    console.warn('Stock txn marker change log write failed:', err?.message)
  }
}

function parseBody(body = {}) {
  const id = String(body?.id || '').trim()
  if (!id || id.length > MAX_ID_LENGTH) return { error: 'ต้องระบุ id ของรายการเคลื่อนไหว' }

  const hasPartId = Object.prototype.hasOwnProperty.call(body, 'partId')
  if (!hasPartId) return { value: { id, action: 'delete' } }

  const rawPartId = body?.partId
  if (rawPartId !== null && typeof rawPartId !== 'string') {
    return { error: 'partId ต้องเป็น string หรือ null' }
  }
  const partId = rawPartId === null ? null : rawPartId.trim()
  if (partId !== null && !partId) return { error: 'partId ต้องไม่เป็นค่าว่าง' }
  if (partId !== null && partId.length > MAX_ID_LENGTH) return { error: 'partId ยาวเกินกำหนด' }

  const expectedPartId = String(body?.expectedPartId || '').trim()
  if (expectedPartId.length > MAX_ID_LENGTH) return { error: 'expectedPartId ยาวเกินกำหนด' }
  if (partId === null && !expectedPartId) {
    return { error: 'ต้องระบุ expectedPartId เมื่อถอด marker' }
  }

  return {
    value: {
      id,
      action: partId === null ? 'detach' : 'link',
      partId,
      expectedPartId,
    },
  }
}

async function readTxn(db, id) {
  return db.prepare('SELECT * FROM stocktransactions WHERE id = ?').bind(id).first()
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
  if (!auth || auth._inactive) {
    return jr({ data: null, error: 'Unauthorized: missing, invalid, or inactive token' }, 401)
  }
  if (auth.role === 'viewer') return jr({ data: null, error: 'Forbidden: view-only account' }, 403)

  const parsed = parseBody(body)
  if (parsed.error) return jr({ data: null, error: parsed.error }, 400)
  const { id, action, partId, expectedPartId } = parsed.value

  const canEdit = hasMenuEditPermission(auth, WRITE_MENUS)
  const canDelete = hasMenuDeletePermission(auth, WRITE_MENUS)
  if ((action === 'delete' ? !canDelete : !canEdit)) {
    return jr(
      { data: null, error: `Forbidden: stock ${action === 'delete' ? 'delete' : 'edit'} permission required` },
      403
    )
  }

  try {
    if (action === 'link') {
      const livePart = await db.prepare('SELECT id FROM spareparts WHERE id = ?').bind(partId).first()
      if (!livePart) {
        return jr({ data: null, error: `ไม่พบอะไหล่รหัส ${partId} สำหรับผูกกับรายการเคลื่อนไหว` }, 404)
      }
    }

    if (action === 'link') {
      // Only claim an unlinked marker (or re-apply the same link). Never steal
      // a ledger row that already belongs to another part.
      const row = await db
        .prepare(
          `UPDATE stocktransactions
           SET Part_ID = ?
           WHERE id = ?
             AND (Part_ID IS NULL OR TRIM(Part_ID) = '' OR Part_ID = ?)
           RETURNING *`
        )
        .bind(partId, id, partId)
        .first()
      if (!row) {
        const live = await readTxn(db, id)
        if (!live) return jr({ data: null, error: `ไม่พบข้อมูลรายการเคลื่อนไหว ${id}` }, 404)
        return jr({ data: null, error: 'รายการเคลื่อนไหวผูกกับอะไหล่อื่นอยู่แล้ว' }, 409)
      }
      await logRealtimeEvent(db, 'UPDATE', row)
      return jr({ data: row, error: null })
    }

    if (action === 'detach') {
      // Detaching an applied movement would let a follow-up delete remove it
      // as an "orphan" without reversing stock. Only detach when the movement
      // is already reversed (live stock = Qty_Before), has no stock effect, or
      // the linked part is gone.
      const row = await db
        .prepare(
          `UPDATE stocktransactions
           SET Part_ID = NULL
           WHERE id = ?
             AND Part_ID = ?
             AND (
               Qty_Change IS NULL
               OR CAST(Qty_Change AS REAL) = 0
               OR NOT EXISTS (SELECT 1 FROM spareparts WHERE id = ?)
               OR CAST(Qty_Before AS REAL) = (SELECT CAST(Stock_Qty AS REAL) FROM spareparts WHERE id = ?)
             )
           RETURNING *`
        )
        .bind(id, expectedPartId, expectedPartId, expectedPartId)
        .first()
      if (!row) {
        const live = await readTxn(db, id)
        if (!live) return jr({ data: null, error: `ไม่พบข้อมูลรายการเคลื่อนไหว ${id}` }, 404)
        if (String(live.Part_ID || '') !== String(expectedPartId)) {
          return jr({ data: null, error: 'รายการเคลื่อนไหวผูกกับอะไหล่รายการอื่นอยู่' }, 409)
        }
        return jr(
          { data: null, error: 'ยังถอด marker ไม่ได้: สต็อกยังไม่ถูกคืนหรือถูกแก้ไขภายหลัง กรุณาคืนสต็อกก่อน' },
          409
        )
      }
      await logRealtimeEvent(db, 'UPDATE', row)
      return jr({ data: row, error: null })
    }

    // Delete is safe only when the row cannot still be applied:
    // - zero stock change, or no part link (unapplied marker/orphan)
    // - the live part no longer exists
    // - live stock equals Qty_Before (the movement was already reversed)
    const deleted = await db
      .prepare(
        `DELETE FROM stocktransactions
         WHERE id = ?
           AND (
             Qty_Change IS NULL
             OR CAST(Qty_Change AS REAL) = 0
             OR TRIM(COALESCE(Part_ID, '')) = ''
             OR NOT EXISTS (SELECT 1 FROM spareparts WHERE id = stocktransactions.Part_ID)
             OR CAST(Qty_Before AS REAL) = (SELECT CAST(Stock_Qty AS REAL) FROM spareparts WHERE id = stocktransactions.Part_ID)
           )
         RETURNING *`
      )
      .bind(id)
      .first()
    if (!deleted) {
      const live = await readTxn(db, id)
      if (!live) return jr({ data: { id, deleted: false }, error: null })
      return jr(
        {
          data: null,
          error: 'ยังลบรายการเคลื่อนไหวไม่ได้: สต็อกยังไม่ถูกคืนหรือถูกแก้ไขภายหลัง กรุณาคืนสต็อกก่อน',
        },
        409
      )
    }
    await logRealtimeEvent(db, 'DELETE', deleted)
    return jr({ data: { ...deleted, deleted: true }, error: null })
  } catch (err) {
    console.error('Stock txn marker endpoint failed:', err)
    return jr({ data: null, error: err?.message || 'บันทึกรายการเคลื่อนไหวไม่สำเร็จ' }, 500)
  }
}
