// functions/api/auth/line/exchange.js
// One-time exchange for LINE login sessions. The OAuth/magic-link redirect
// never carries the bearer token or profile in the URL; the browser POSTs the
// short-lived code here and receives the session in the JSON response body.

import { corsHeaders, jsonResponse } from '../../_auth.js'

const EXCHANGE_CODE_TTL_MS = 2 * 60 * 1000
const EXCHANGE_KEY_PREFIX = 'line_exchange_'

function getDb(env) {
  return env?.DB || env?.textileops_db
}

export async function onRequestOptions(context) {
  return new Response(null, { status: 204, headers: corsHeaders(context?.request) })
}

export async function onRequestPost(context) {
  const { request, env } = context
  const jr = (data, status) => jsonResponse(data, status, request)
  const db = getDb(env)
  if (!db) return jr({ ok: false, error: 'D1 Database binding (DB) not configured' }, 500)

  let body = {}
  try {
    body = await request.json()
  } catch {
    return jr({ ok: false, error: 'Invalid JSON body' }, 400)
  }

  const code = String(body?.code || '').trim()
  if (!code || !/^[A-Za-z0-9_-]{8,120}$/.test(code)) {
    return jr({ ok: false, error: 'Invalid exchange code' }, 400)
  }

  const key = `${EXCHANGE_KEY_PREFIX}${code}`
  let exchangeData = null
  try {
    const deletedRow = await db.prepare('DELETE FROM appconfigs WHERE key = ? RETURNING value').bind(key).first()
    if (deletedRow?.value) {
      try { exchangeData = JSON.parse(deletedRow.value) } catch { exchangeData = null }
    }
  } catch {
    // The one-time code must be consumed atomically. A read-then-delete
    // fallback would allow concurrent replays and could report success even if
    // the DELETE failed, so fail closed instead.
    return jr({ ok: false, error: 'ไม่สามารถยืนยันรหัสเข้าสู่ระบบได้ กรุณาลองใหม่อีกครั้ง' }, 503)
  }

  const createdAt = Number(exchangeData?.created_at)
  const isExpired = !Number.isFinite(createdAt)
    || createdAt <= 0
    || Date.now() - createdAt > EXCHANGE_CODE_TTL_MS
  if (!exchangeData || isExpired || !exchangeData.token || !exchangeData.user) {
    return jr({ ok: false, error: 'ลิงก์เข้าสู่ระบบหมดอายุ กรุณาเข้าสู่ระบบใหม่อีกครั้ง' }, 401)
  }
  if (exchangeData.user.status === 'inactive') {
    return jr({ ok: false, error: 'บัญชีผู้ใช้นี้ถูกระงับการใช้งาน' }, 403)
  }

  return jr({
    ok: true,
    token: exchangeData.token,
    user: exchangeData.user,
  }, 200)
}
