// functions/api/auth/line/exchange.js
// One-time exchange for LINE login sessions. The OAuth/magic-link redirect
// never carries the bearer token or profile in the URL; the browser POSTs the
// short-lived code here and receives the session in the JSON response body.

import { corsHeaders, jsonResponse, createAuthToken, getLiveTokenVersion, getLiveTokenRevokedBefore } from '../../_auth.js'
import { upsertLineUserInDb } from '../../line-webhook.js'
import { getConfigValue } from './_lineStore.js'
import { isSessionTimestampExpired } from './qrSession.js'

const EXCHANGE_CODE_TTL_MS = 2 * 60 * 1000
const MAGIC_TOKEN_TTL_MS = 15 * 60 * 1000
const EXCHANGE_KEY_PREFIX = 'line_exchange_'
const MAGIC_KEY_PREFIX = 'line_magic_'
const USER_COLS = 'id, username, full_name, role, status, permissions, line_user_id, line_display_name, line_picture_url'

function getDb(env) {
  return env?.DB || env?.textileops_db
}

async function consumeConfigKeyAtomic(db, key) {
  const deletedRow = await db.prepare('DELETE FROM appconfigs WHERE key = ? RETURNING value').bind(key).first()
  if (!deletedRow?.value) return null
  try { return JSON.parse(deletedRow.value) } catch { return null }
}

async function handleMagicTokenExchange(db, env, magicToken, jr) {
  if (!/^[A-Za-z0-9_-]{6,120}$/.test(magicToken)) {
    return jr({ ok: false, error: 'Invalid magic token' }, 400)
  }
  let lineSettings = {}
  try {
    lineSettings = (await getConfigValue(db, 'line_settings', { throwOnError: true })) || {}
  } catch (err) {
    console.warn('Magic link exchange line_settings read failed:', err?.message)
    return jr({ ok: false, error: 'ไม่สามารถตรวจสอบสถานะ LINE Login ได้ชั่วคราว กรุณาลองใหม่อีกครั้ง' }, 503)
  }
  if (lineSettings.login_enabled === false || lineSettings.login_enabled === 'false') {
    return jr({ ok: false, error: 'LINE Login ถูกปิดใช้งานโดยผู้ดูแลระบบ' }, 403)
  }
  let magicData = null
  try {
    magicData = await consumeConfigKeyAtomic(db, `${MAGIC_KEY_PREFIX}${magicToken}`)
  } catch {
    return jr({ ok: false, error: 'ไม่สามารถยืนยันรหัสเข้าสู่ระบบได้ กรุณาลองใหม่อีกครั้ง' }, 503)
  }
  const isExpired = isSessionTimestampExpired(magicData?.created_at, MAGIC_TOKEN_TTL_MS)
  if (!magicData || magicData.consumed || isExpired || !magicData.token || !magicData.user) {
    return jr({ ok: false, error: 'ลิงก์เข้าสู่ระบบหมดอายุ กรุณาสแกน QR Code หรือกดเข้าสู่ระบบใหม่อีกครั้ง' }, 401)
  }

  let activeUser = null
  try {
    if (magicData.user.id) {
      activeUser = await db.prepare(`SELECT ${USER_COLS} FROM users WHERE id = ?`).bind(magicData.user.id).first()
    }
    if (!activeUser && magicData.user.line_user_id) {
      activeUser = await db.prepare(`SELECT ${USER_COLS} FROM users WHERE line_user_id = ?`).bind(magicData.user.line_user_id).first()
    }
    if (!activeUser && magicData.user.line_user_id) {
      // Match the legacy GET magic-link path (and A-01 policy): auto re-provision deleted LINE users.
      const lineSettings = (await getConfigValue(db, 'line_settings')) || {}
      activeUser = await upsertLineUserInDb(
        db,
        {
          userId: magicData.user.line_user_id,
          displayName: magicData.user.full_name || magicData.user.line_display_name || magicData.user.username,
          pictureUrl: magicData.user.line_picture_url || null,
        },
        lineSettings
      )
    }
  } catch (err) {
    console.warn('Magic link exchange user lookup/reprovision failed:', err?.message)
    return jr({ ok: false, error: 'ไม่สามารถตรวจสอบข้อมูลผู้ใช้งานได้ชั่วคราว กรุณาลองใหม่อีกครั้ง' }, 503)
  }
  if (!activeUser) {
    return jr({ ok: false, error: 'ไม่พบบัญชีผู้ใช้งานนี้ในระบบ กรุณาเข้าสู่ระบบใหม่อีกครั้ง' }, 401)
  }
  const appUser = activeUser
  if (appUser.status === 'inactive') {
    return jr({ ok: false, error: 'บัญชีผู้ใช้นี้ถูกระงับการใช้งาน กรุณาติดต่อผู้ดูแลระบบ' }, 403)
  }
  if (typeof appUser.permissions === 'string') {
    try { appUser.permissions = JSON.parse(appUser.permissions) } catch {}
  }

  const ver = await getLiveTokenVersion(db, appUser.id)
  const revokedBefore = await getLiveTokenRevokedBefore(db, appUser.id)
  const freshToken = await createAuthToken(env, {
    uid: appUser.id,
    username: appUser.username,
    role: appUser.role,
    line_user_id: appUser.line_user_id,
    ver,
  }, { minIssuedAt: revokedBefore })

  return jr({ ok: true, token: freshToken, user: appUser }, 200)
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

  const magicToken = String(body?.magic_token || '').trim()
  if (magicToken) {
    return handleMagicTokenExchange(db, env, magicToken, jr)
  }

  const code = String(body?.code || '').trim()
  if (!code || !/^[A-Za-z0-9_-]{8,120}$/.test(code)) {
    return jr({ ok: false, error: 'Invalid exchange code' }, 400)
  }

  const key = `${EXCHANGE_KEY_PREFIX}${code}`
  let exchangeData = null
  try {
    exchangeData = await consumeConfigKeyAtomic(db, key)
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
