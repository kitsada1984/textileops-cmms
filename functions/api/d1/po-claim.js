// functions/api/d1/po-claim.js
// Cloudflare Pages Function: short-lived receive claim for a Purchase Order.
// Prevents two tabs/devices from quick-receiving the same PO concurrently.
// SECURITY: authenticated Bearer token + live role check; no raw SQL from input.

import {
  corsHeaders,
  jsonResponse,
  verifyAuthToken,
  getBearerToken,
  resolveLiveAuthUser,
} from '../_auth.js'
import { hasMenuWritePermission } from './stock-cas.js'

const MAX_PO_ID_LENGTH = 200
const CLAIM_TTL_MS = 5 * 60 * 1000
const ACTIONS = new Set(['claim', 'release', 'renew'])
const CLAIM_WRITE_MENUS = ['purchasing']

export async function onRequestOptions(context) {
  return new Response(null, { status: 204, headers: corsHeaders(context?.request) })
}

function parseClaimBody(body = {}) {
  const poId = String(body?.poId ?? '').trim()
  const action = String(body?.action ?? '').trim().toLowerCase()

  if (!poId) return { error: 'poId is required' }
  if (poId.length > MAX_PO_ID_LENGTH) return { error: 'poId is too long' }
  if (!ACTIONS.has(action)) return { error: "action must be 'claim' or 'release'" }

  return { value: { poId, action } }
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
  // Claiming blocks the PO for other users, so it requires the same live
  // purchasing write permission as the receive mutation itself. Release is
  // always allowed for the claim owner so a revoked permission cannot strand a
  // lock until its TTL expires.
  const parsed = parseClaimBody(body)
  if (parsed.error) {
    return jr({ data: null, error: parsed.error }, 400)
  }
  const { poId, action } = parsed.value
  const purchasingActions = Array.isArray(auth.permissions?.purchasing) ? auth.permissions.purchasing : []
  const canClaimPO = hasMenuWritePermission(auth, CLAIM_WRITE_MENUS) || purchasingActions.includes('delete')
  if ((action === 'claim' || action === 'renew') && !canClaimPO) {
    return jr(
      { data: null, error: 'ไม่อนุญาต: ต้องมีสิทธิ์เพิ่มหรือแก้ไขในเมนูจัดซื้อ' },
      403
    )
  }

  const claimedBy = String(auth.uid ?? auth.username ?? '').trim()
  if (!claimedBy) {
    return jr({ data: null, error: 'Unauthorized: token has no user identity' }, 401)
  }

  try {
    if (action === 'renew') {
      const renewedAt = new Date().toISOString()
      const renewRes = await db
        .prepare('UPDATE po_receive_claims SET claimed_at = ? WHERE po_id = ? AND claimed_by = ?')
        .bind(renewedAt, poId, claimedBy)
        .run()
      const changes = Number(renewRes?.meta?.changes ?? renewRes?.changes ?? 0)
      return jr({ data: { po_id: poId, renewed: changes > 0 }, error: null }, 200)
    }

    if (action === 'claim') {
      const now = Date.now()
      const claimedAt = new Date(now).toISOString()
      const expiredBefore = new Date(now - CLAIM_TTL_MS).toISOString()

      // Single atomic statement: insert only when no claim exists, or replace
      // one that expired. A live claim yields no row -> 409, never an overwrite.
      const insertRes = await db
        .prepare(
          `INSERT INTO po_receive_claims (po_id, claimed_at, claimed_by)
           VALUES (?, ?, ?)
           ON CONFLICT(po_id) DO UPDATE SET
             claimed_at = excluded.claimed_at,
             claimed_by = excluded.claimed_by
           WHERE po_receive_claims.claimed_at IS NULL
              OR po_receive_claims.claimed_at <= ?
           RETURNING po_id, claimed_at, claimed_by`
        )
        .bind(poId, claimedAt, claimedBy, expiredBefore)
        .all()
      const claimed = Array.isArray(insertRes?.results) ? insertRes.results[0] : null

      if (claimed) {
        return jr({ data: claimed, error: null }, 200)
      }

      const current = await db
        .prepare('SELECT po_id, claimed_at, claimed_by FROM po_receive_claims WHERE po_id = ?')
        .bind(poId)
        .first()

      return jr(
        {
          data: null,
          error: 'ใบสั่งซื้อนี้กำลังถูกบันทึกโดยผู้ใช้อื่น กรุณารอสักครู่แล้วลองใหม่',
          claim: current || null,
        },
        409
      )
    }

    const releaseRes = await db
      .prepare('DELETE FROM po_receive_claims WHERE po_id = ? AND claimed_by = ?')
      .bind(poId, claimedBy)
      .run()
    const changes = Number(releaseRes?.meta?.changes ?? releaseRes?.changes ?? 0)

    return jr({ data: { po_id: poId, released: changes > 0 }, error: null }, 200)
  } catch (err) {
    return jr({ data: null, error: err?.message || 'PO claim operation failed' }, 500)
  }
}
