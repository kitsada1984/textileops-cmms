// functions/api/auth/line/callback.js
// Cloudflare Pages Function: LINE OAuth Callback Handler
// Exchanges code for profile, upserts user in D1, issues session token, and redirects back

import { CORS_HEADERS, createAuthToken, verifyAuthToken, getLiveTokenVersion, getLiveTokenRevokedBefore } from '../../_auth.js'
import {
  QR_SESSION_TTL_MS,
  INACTIVE_LINE_USER_MESSAGE,
  isSessionTimestampExpired,
  qrSessionKey,
  qrBindKey,
  normalizeQrSessionCode,
  readCookieValue,
  generateOpaqueToken,
  buildAwaitingConfirmQrSession,
  buildInactiveQrSession,
  buildQrConfirmCookie,
} from './qrSession.js'
import { getLineDb, getConfigValue, saveConfigValue, deleteConfigValue } from './_lineStore.js'

const OAUTH_STATE_COOKIE = 'line_oauth_state'
const OAUTH_REPLAY_COOKIE = 'line_oauth_replay'
const OAUTH_STATE_COOKIE_PATH = '/api/auth/line'
const OAUTH_CALLBACK_REPLAY_TTL_MS = 60 * 1000
const OAUTH_CALLBACK_POLL_ATTEMPTS = 20
const OAUTH_CALLBACK_POLL_DELAY_MS = 100

async function buildOAuthCallbackCacheKey(code, nonce) {
  const input = new TextEncoder().encode(`${String(code)}:${String(nonce)}`)
  const digest = await crypto.subtle.digest('SHA-256', input)
  const hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
  return `line_oauth_cb_${hex.slice(0, 32)}`
}

async function claimReplaySlot(db, cacheKey) {
  if (!db || !cacheKey || typeof db.prepare !== 'function') return 'skip'
  try {
    const res = await db
      .prepare('INSERT OR IGNORE INTO appconfigs (key, value, updated_at) VALUES (?, ?, datetime(\'now\'))')
      .bind(cacheKey, JSON.stringify({ status: 'pending', created_at: Date.now() }))
      .run()
    const changes = res?.meta?.changes ?? res?.changes
    if (changes === 0) return 'exists'
    return 'claimed'
  } catch (err) {
    console.warn('LINE OAuth replay claim failed:', err?.message)
    return 'skip'
  }
}

async function releaseReplayClaim(db, cacheKey) {
  if (!db || !cacheKey) return
  try {
    await deleteConfigValue(db, cacheKey)
  } catch (err) {
    console.warn('LINE OAuth replay claim release failed:', err?.message)
  }
}

async function waitForReplayRedirect(db, cacheKey, urlObj) {
  for (let i = 0; i < OAUTH_CALLBACK_POLL_ATTEMPTS; i += 1) {
    const replayed = await readReplayRedirect(db, cacheKey, urlObj)
    if (replayed) return replayed
    try {
      const current = await getConfigValue(db, cacheKey)
      if (!current || typeof current !== 'object' || current.status !== 'pending') break
      if (isSessionTimestampExpired(current.created_at, OAUTH_CALLBACK_REPLAY_TTL_MS)) break
    } catch {
      break
    }
    await new Promise((resolve) => setTimeout(resolve, OAUTH_CALLBACK_POLL_DELAY_MS))
  }
  return null
}

async function readReplayRedirect(db, cacheKey, urlObj) {
  if (!db || !cacheKey) return null
  try {
    const cached = await getConfigValue(db, cacheKey)
    if (!cached || typeof cached !== 'object') return null
    if (cached.status !== 'done' || typeof cached.redirect_url !== 'string' || !cached.redirect_url) return null
    if (isSessionTimestampExpired(cached.created_at, OAUTH_CALLBACK_REPLAY_TTL_MS)) return null
    const extraCookies = cached.confirm_token ? [buildQrConfirmCookie(urlObj, cached.confirm_token)] : []
    return withClearedOAuthCookie(Response.redirect(cached.redirect_url, 302), urlObj, extraCookies)
  } catch (err) {
    console.warn('LINE OAuth replay cache read failed:', err?.message)
    return null
  }
}

async function saveReplayRedirect(db, cacheKey, { redirectUrl, confirmToken } = {}) {
  if (!db || !cacheKey || !redirectUrl) return
  try {
    await saveConfigValue(db, cacheKey, {
      status: 'done',
      redirect_url: redirectUrl,
      ...(confirmToken ? { confirm_token: confirmToken } : {}),
      created_at: Date.now(),
    })
  } catch (err) {
    console.warn('LINE OAuth replay cache save failed:', err?.message)
  }
}

async function resolveBoundQrSession(db, stateData, now = Date.now()) {
  const bindId = String(stateData?.qrBindId || '').trim()
  if (!bindId) return null
  const bindRecord = await getConfigValue(db, qrBindKey(bindId), { throwOnError: true })
  if (!bindRecord || typeof bindRecord !== 'object' || !bindRecord.code) return null
  if (isSessionTimestampExpired(bindRecord.created_at, QR_SESSION_TTL_MS, now)) return null
  const sessionCode = normalizeQrSessionCode(bindRecord.code)
  if (!sessionCode) return null
  const sessionKey = qrSessionKey(sessionCode)
  const session = await getConfigValue(db, sessionKey, { throwOnError: true })
  if (!session || typeof session !== 'object') return null
  if (session.status !== 'pending') return null
  if (isSessionTimestampExpired(session.created_at, QR_SESSION_TTL_MS, now)) return null
  const storedSessionCode = session.code ? normalizeQrSessionCode(session.code) : sessionCode
  if (storedSessionCode !== sessionCode) return null
  if (!session.bind_id || session.bind_id !== bindId) return null
  return { bindId, sessionCode, sessionKey, session }
}

async function updateBoundQrSession(db, stateData, buildSessionUpdate) {
  const bound = await resolveBoundQrSession(db, stateData)
  if (!bound) return null
  const updatedSession = buildSessionUpdate(bound.session, bound.sessionCode)
  if (!updatedSession) return null
  await saveConfigValue(db, bound.sessionKey, updatedSession)
  return updatedSession
}

async function rejectInactiveQrSession(db, stateData, { error }) {
  await updateBoundQrSession(db, stateData, (existingSession, sessionCode) =>
    buildInactiveQrSession(existingSession, { code: sessionCode, error })
  )
}

async function awaitQrSessionConfirmation(db, stateData, { user }) {
  const confirmId = generateOpaqueToken(18)
  const updatedSession = await updateBoundQrSession(db, stateData, (existingSession, sessionCode) =>
    buildAwaitingConfirmQrSession(existingSession, { code: sessionCode, confirmId, user })
  )
  if (!updatedSession) return null
  return { confirmId, sessionCode: updatedSession.code }
}

function firstTrimmed(...values) {
  for (const v of values) {
    const trimmed = String(v ?? '').trim()
    if (trimmed) return trimmed
  }
  return ''
}

function buildOAuthReplayCookie(urlObj, nonce) {
  const maxAge = Math.max(1, Math.floor(OAUTH_CALLBACK_REPLAY_TTL_MS / 1000))
  return `${OAUTH_REPLAY_COOKIE}=${encodeURIComponent(String(nonce || ''))}; HttpOnly; SameSite=Lax; Path=${OAUTH_STATE_COOKIE_PATH}; Max-Age=${maxAge}${urlObj.protocol === 'https:' ? '; Secure' : ''}`
}

function withClearedOAuthCookie(response, urlObj, extraCookies = []) {
  const headers = new Headers(response.headers)
  headers.append(
    'Set-Cookie',
    `${OAUTH_STATE_COOKIE}=; HttpOnly; SameSite=Lax; Path=${OAUTH_STATE_COOKIE_PATH}; Max-Age=0${urlObj.protocol === 'https:' ? '; Secure' : ''}`
  )
  for (const cookie of extraCookies) headers.append('Set-Cookie', cookie)
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

export const VIEWER_DEFAULT_PERMISSIONS = {
  dashboard: ['view'],
  machines: ['view'],
  cylinders: ['view'],
  workorders: ['view'],
  pm: ['view'],
  designbom: ['view'],
  needlestock: ['view'],
  spareparts: ['view'],
  purchasing: ['view'],
  stock: ['view'],
  reports: ['view'],
  logs: ['view'],
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS })
}

export async function onRequestGet(context) {
  const { request, env } = context
  const db = getLineDb(env)
  const urlObj = new URL(request.url)

  const error = urlObj.searchParams.get('error')
  const errorDescription = urlObj.searchParams.get('error_description')
  const code = urlObj.searchParams.get('code')
  const state = urlObj.searchParams.get('state')

  // Handle LINE user cancellation or authorization errors
  if (error) {
    const redirectUrl = new URL('/', urlObj.origin)
    redirectUrl.searchParams.set('line_error', errorDescription || error || 'การยืนยันตัวตนผ่าน LINE ถูกยกเลิก')
    return Response.redirect(redirectUrl.toString(), 302)
  }

  if (!code || !state) {
    const redirectUrl = new URL('/', urlObj.origin)
    redirectUrl.searchParams.set('line_error', 'ไม่พบข้อมูลยืนยันตัวตน (Authorization Code หรือ State) จาก LINE')
    return Response.redirect(redirectUrl.toString(), 302)
  }

  // Verify HMAC-signed CSRF state and that it is bound to this browser session
  const stateData = await verifyAuthToken(env, state)
  if (!stateData || stateData.purpose !== 'line_login_state') {
    const redirectUrl = new URL('/', urlObj.origin)
    redirectUrl.searchParams.set('line_error', 'เซสชันการยืนยันตัวตนหมดอายุหรือไม่ถูกต้อง (CSRF Failed) กรุณาลองใหม่อีกครั้ง')
    return Response.redirect(redirectUrl.toString(), 302)
  }
  // B24/B20: always bind callback replay to the originating browser via either the
  // active OAuth state cookie OR the short-lived HttpOnly replay cookie issued when
  // the first success response cleared line_oauth_state. Cookie-less requests never
  // reach the replay cache.
  const browserNonce = readCookieValue(request, OAUTH_STATE_COOKIE)
  const replayNonce = readCookieValue(request, OAUTH_REPLAY_COOKIE)
  const matchesStateCookie = Boolean(stateData.nonce && browserNonce && browserNonce === String(stateData.nonce))
  const matchesReplayCookie = Boolean(stateData.nonce && replayNonce && replayNonce === String(stateData.nonce))
  if (!matchesStateCookie && !matchesReplayCookie) {
    const redirectUrl = new URL('/', urlObj.origin)
    redirectUrl.searchParams.set('line_error', 'เซสชันการยืนยันตัวตนไม่ผูกกับเบราว์เซอร์นี้ (CSRF Failed) กรุณาเข้าสู่ระบบใหม่อีกครั้ง')
    return Response.redirect(redirectUrl.toString(), 302)
  }

  const replayKey = db && stateData.nonce ? await buildOAuthCallbackCacheKey(code, stateData.nonce) : null
  const replayed = await readReplayRedirect(db, replayKey, urlObj)
  if (replayed) return replayed

  // Only the active state cookie may initiate a new token exchange.
  if (!matchesStateCookie) {
    const redirectUrl = new URL('/', urlObj.origin)
    redirectUrl.searchParams.set('line_error', 'เซสชันการยืนยันตัวตนไม่ผูกกับเบราว์เซอร์นี้ (CSRF Failed) กรุณาเข้าสู่ระบบใหม่อีกครั้ง')
    return Response.redirect(redirectUrl.toString(), 302)
  }

  // Coordinate concurrent duplicate hits with an atomic pending claim.
  const claimState = await claimReplaySlot(db, replayKey)
  if (claimState === 'exists') {
    const waited = await waitForReplayRedirect(db, replayKey, urlObj)
    if (waited) return waited
    const retryUrl = new URL('/', urlObj.origin)
    retryUrl.searchParams.set(
      'line_error',
      'กำลังดำเนินการเข้าสู่ระบบด้วย LINE อยู่หรือรหัสยืนยันตัวตนหมดเวลา กรุณากด "เข้าสู่ระบบด้วย LINE" ใหม่อีกครั้ง'
    )
    return withClearedOAuthCookie(Response.redirect(retryUrl.toString(), 302), urlObj)
  }
  let replaySaved = false
  const releaseClaimIfUnsaved = async () => {
    if (claimState === 'claimed' && !replaySaved) {
      await releaseReplayClaim(db, replayKey)
    }
  }

  try {
  // Load LINE configuration
  const lineSettings = (await getConfigValue(db, 'line_settings')) || {}
  if (lineSettings.login_enabled === false || lineSettings.login_enabled === 'false') {
    const redirectUrl = new URL('/', urlObj.origin)
    redirectUrl.searchParams.set('line_error', 'LINE Login ถูกปิดใช้งานโดยผู้ดูแลระบบ')
    return Response.redirect(redirectUrl.toString(), 302)
  }
  const channelId = firstTrimmed(
    lineSettings.login_channel_id,
    lineSettings.channel_id,
    env?.LINE_LOGIN_CHANNEL_ID,
    env?.LINE_CHANNEL_ID
  )
  const channelSecret = firstTrimmed(
    lineSettings.login_channel_secret,
    lineSettings.channel_secret,
    env?.LINE_LOGIN_CHANNEL_SECRET,
    env?.LINE_CHANNEL_SECRET
  )
  const configuredCallback = lineSettings.login_callback_url?.trim()
  const redirectUri = configuredCallback || `${urlObj.origin}/api/auth/line/callback`

  if (!channelId || !channelSecret) {
    const redirectUrl = new URL('/', urlObj.origin)
    redirectUrl.searchParams.set('line_error', 'ระบบยังไม่ได้ตั้งค่า LINE Login Channel ID หรือ Channel Secret')
    return Response.redirect(redirectUrl.toString(), 302)
  }

  // Exchange authorization code for access token
  const tokenParams = new URLSearchParams()
  tokenParams.set('grant_type', 'authorization_code')
  tokenParams.set('code', code)
  tokenParams.set('redirect_uri', redirectUri)
  tokenParams.set('client_id', channelId)
  tokenParams.set('client_secret', channelSecret)

  let accessToken = ''
  try {
    const tokenRes = await fetch('https://api.line.me/oauth2/v2.1/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: tokenParams.toString(),
    })

    const tokenData = await tokenRes.json().catch(() => ({}))
    if (!tokenRes.ok || !tokenData.access_token) {
      const rawErr = String(tokenData.error_description || tokenData.error || '').trim()
      const isInvalidCode =
        tokenData.error === 'invalid_grant' ||
        /invalid authorization code/i.test(rawErr)
      const errMsg = isInvalidCode
        ? 'รหัสยืนยันตัวตนจาก LINE หมดอายุหรือถูกใช้งานไปแล้ว กรุณากด "เข้าสู่ระบบด้วย LINE" ใหม่อีกครั้ง'
        : rawErr || 'แลกเปลี่ยน Token กับ LINE ไม่สำเร็จ'
      const redirectUrl = new URL('/', urlObj.origin)
      redirectUrl.searchParams.set('line_error', `LINE Login ล้มเหลว: ${errMsg}`)
      await releaseClaimIfUnsaved()
      return withClearedOAuthCookie(Response.redirect(redirectUrl.toString(), 302), urlObj)
    }
    accessToken = tokenData.access_token
  } catch (err) {
    const redirectUrl = new URL('/', urlObj.origin)
    redirectUrl.searchParams.set('line_error', `เชื่อมต่อกับ LINE Server ไม่สำเร็จ: ${err.message}`)
    return Response.redirect(redirectUrl.toString(), 302)
  }

  // Fetch LINE user profile
  let lineProfile = null
  try {
    const profileRes = await fetch('https://api.line.me/v2/profile', {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
    if (!profileRes.ok) {
      const redirectUrl = new URL('/', urlObj.origin)
      redirectUrl.searchParams.set('line_error', 'ไม่สามารถอ่านโปรไฟล์ผู้ใช้จาก LINE ได้')
      return Response.redirect(redirectUrl.toString(), 302)
    }
    lineProfile = await profileRes.json()
  } catch (err) {
    const redirectUrl = new URL('/', urlObj.origin)
    redirectUrl.searchParams.set('line_error', `เกิดข้อผิดพลาดในการดึงโปรไฟล์ LINE: ${err.message}`)
    return Response.redirect(redirectUrl.toString(), 302)
  }

  if (!lineProfile?.userId) {
    const redirectUrl = new URL('/', urlObj.origin)
    redirectUrl.searchParams.set('line_error', 'ไม่พบ LINE User ID ในโปรไฟล์')
    return Response.redirect(redirectUrl.toString(), 302)
  }

  if (!db) {
    const redirectUrl = new URL('/', urlObj.origin)
    redirectUrl.searchParams.set('line_error', 'ไม่พบการเชื่อมต่อฐานข้อมูล D1')
    return Response.redirect(redirectUrl.toString(), 302)
  }

  // Database operations: find or create user
  let appUser = null
  try {
    // 1. Look up user by line_user_id
    const existing = await db
      .prepare(
        'SELECT id, username, full_name, role, status, permissions, line_user_id, line_display_name, line_picture_url FROM users WHERE line_user_id = ?'
      )
      .bind(lineProfile.userId)
      .first()

    if (existing) {
      if (existing.status === 'inactive') {
        try {
          await rejectInactiveQrSession(db, stateData, { error: INACTIVE_LINE_USER_MESSAGE })
        } catch (rejectSyncErr) {
          console.warn('LINE OAuth QR rejection sync failed:', rejectSyncErr?.message)
          const errorUrl = new URL('/', urlObj.origin)
          errorUrl.searchParams.set(
            'line_error',
            'ไม่สามารถบันทึกสถานะบัญชีที่ถูกระงับได้ กรุณาลองใหม่อีกครั้ง'
          )
          return Response.redirect(errorUrl.toString(), 302)
        }
        const redirectUrl = new URL('/', urlObj.origin)
        redirectUrl.searchParams.set('line_error', INACTIVE_LINE_USER_MESSAGE)
        return Response.redirect(redirectUrl.toString(), 302)
      }

      // Update latest LINE display name and avatar
      await db
        .prepare(
          'UPDATE users SET line_display_name = ?, line_picture_url = ?, updated_at = datetime(\'now\') WHERE id = ?'
        )
        .bind(
          lineProfile.displayName || existing.line_display_name,
          lineProfile.pictureUrl || existing.line_picture_url,
          existing.id
        )
        .run()

      let permissions = {}
      try {
        permissions =
          typeof existing.permissions === 'string'
            ? JSON.parse(existing.permissions)
            : existing.permissions || {}
      } catch {}

      appUser = {
        id: existing.id,
        username: existing.username,
        full_name: existing.full_name || lineProfile.displayName || existing.username,
        role: existing.role || 'user',
        status: existing.status || 'active',
        permissions,
        line_user_id: lineProfile.userId,
        line_display_name: lineProfile.displayName || existing.line_display_name,
        line_picture_url: lineProfile.pictureUrl || existing.line_picture_url,
      }
    } else {
      // 2. New LINE User - Auto-provision account
      const defaultRole = lineSettings.login_default_role || 'viewer'
      const defaultPerms =
        defaultRole === 'admin'
          ? {}
          : defaultRole === 'technician'
          ? {
              machines: ['view', 'add', 'edit'],
              cylinders: ['view', 'add', 'edit'],
              workorders: ['view', 'add', 'edit'],
              pm: ['view', 'add', 'edit'],
              needlestock: ['view', 'add', 'edit'],
              spareparts: ['view', 'add', 'edit'],
              stock: ['view', 'add', 'edit'],
            }
          : defaultRole === 'supervisor'
          ? {
              dashboard: ['view', 'add', 'edit', 'delete'],
              machines: ['view', 'add', 'edit', 'delete'],
              cylinders: ['view', 'add', 'edit', 'delete'],
              workorders: ['view', 'add', 'edit', 'delete'],
              pm: ['view', 'add', 'edit', 'delete'],
              designbom: ['view', 'add', 'edit', 'delete'],
              needlestock: ['view', 'add', 'edit', 'delete'],
              spareparts: ['view', 'add', 'edit', 'delete'],
              purchasing: ['view', 'add', 'edit', 'delete'],
              stock: ['view', 'add', 'edit', 'delete'],
              reports: ['view', 'add', 'edit', 'delete'],
              logs: ['view', 'add', 'edit', 'delete'],
            }
          : VIEWER_DEFAULT_PERMISSIONS

      const newId = `usr_${crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '').slice(0, 16) : Math.random().toString(36).slice(2, 18)}`
      let baseUsername = `line_${lineProfile.userId.slice(-6).toLowerCase()}`

      // Ensure unique username
      let dup = await db.prepare('SELECT id FROM users WHERE username = ?').bind(baseUsername).first()
      if (dup) {
        baseUsername = `line_${lineProfile.userId.slice(-10).toLowerCase()}`
        dup = await db.prepare('SELECT id FROM users WHERE username = ?').bind(baseUsername).first()
        if (dup) {
          baseUsername = `line_${lineProfile.userId.slice(-6).toLowerCase()}_${Math.floor(1000 + Math.random() * 9000)}`
        }
      }

      const insertRes = await db
        .prepare(
          `INSERT INTO users (
            id, username, full_name, role, status, permissions,
            line_user_id, line_display_name, line_picture_url,
            created_at, updated_at
          ) SELECT ?, ?, ?, ?, 'active', ?, ?, ?, ?, datetime('now'), datetime('now')
          WHERE NOT EXISTS (SELECT 1 FROM users WHERE line_user_id = ?)`
        )
        .bind(
          newId,
          baseUsername,
          lineProfile.displayName || baseUsername,
          defaultRole,
          JSON.stringify(defaultPerms),
          lineProfile.userId,
          lineProfile.displayName || null,
          lineProfile.pictureUrl || null,
          lineProfile.userId
        )
        .run()
      const insertedCount = Number(insertRes?.meta?.changes ?? insertRes?.changes ?? 1)
      let createdNewUser = insertedCount !== 0
      if (!createdNewUser) {
        const existingNow = await db
          .prepare(
            'SELECT id, username, full_name, role, status, permissions, line_user_id, line_display_name, line_picture_url FROM users WHERE line_user_id = ?'
          )
          .bind(lineProfile.userId)
          .first()
        if (existingNow) {
          let permissions = {}
          try {
            permissions = typeof existingNow.permissions === 'string'
              ? JSON.parse(existingNow.permissions)
              : existingNow.permissions || {}
          } catch {}
          appUser = {
            id: existingNow.id,
            username: existingNow.username,
            full_name: existingNow.full_name || lineProfile.displayName || existingNow.username,
            role: existingNow.role || defaultRole,
            status: existingNow.status || 'active',
            permissions,
            line_user_id: lineProfile.userId,
            line_display_name: existingNow.line_display_name || lineProfile.displayName || null,
            line_picture_url: existingNow.line_picture_url || lineProfile.pictureUrl || null,
          }
        } else {
          createdNewUser = true
        }
      }
      if (createdNewUser) {
        appUser = {
          id: newId,
          username: baseUsername,
          full_name: lineProfile.displayName || baseUsername,
          role: defaultRole,
          status: 'active',
          permissions: defaultPerms,
          line_user_id: lineProfile.userId,
          line_display_name: lineProfile.displayName || null,
          line_picture_url: lineProfile.pictureUrl || null,
        }
      }

      // Realtime SSE broadcast so active clients (Users Management page) update immediately
      if (createdNewUser) try {
        await db
          .prepare(
            "INSERT INTO _d1_change_log (table_name, action, record_id, data, created_at) VALUES ('users', 'INSERT', ?, ?, datetime('now'))"
          )
          .bind(newId, JSON.stringify({ ...appUser, line_user_id: undefined, line_display_name: undefined, line_picture_url: undefined }))
          .run()
      } catch (changeErr) {
        console.warn('Realtime change log insert failed:', changeErr?.message)
      }

      // Audit log entry for user creation
      if (createdNewUser) try {
        const auditId = crypto.randomUUID ? crypto.randomUUID() : (Math.random().toString(36).slice(2) + Date.now())
        await db
          .prepare(`
            INSERT INTO auditlogs (id, Module, ActionType, RecordID, FieldName, OldValue, NewValue, User, Comment, created_at)
            VALUES (?, 'USER', 'CREATE', ?, NULL, NULL, ?, ?, 'ลงทะเบียนผู้ใช้ใหม่ผ่าน LINE OAuth อัตโนมัติ', datetime('now'))
          `)
          .bind(auditId, newId, JSON.stringify(appUser), lineProfile.displayName || baseUsername)
          .run()
      } catch (auditErr) {
        console.warn('User creation audit log failed:', auditErr?.message)
      }
    }
  } catch (err) {
    const redirectUrl = new URL('/', urlObj.origin)
    redirectUrl.searchParams.set('line_error', `บันทึกข้อมูลผู้ใช้งานไม่สำเร็จ: ${err.message}`)
    return Response.redirect(redirectUrl.toString(), 302)
  }

  // Desktop QR requires an explicit phone-side confirmation before desktop
  // polling can receive a bearer token.
  let awaitingConfirm
  try {
    awaitingConfirm = await awaitQrSessionConfirmation(db, stateData, { user: appUser })
  } catch (sessionSyncErr) {
    console.warn('LINE OAuth QR confirmation sync failed:', sessionSyncErr?.message)
    const errorUrl = new URL('/', urlObj.origin)
    errorUrl.searchParams.set(
      'line_error',
      'บันทึกสถานะรอการยืนยันการเข้าสู่ระบบด้วย QR ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง'
    )
    return Response.redirect(errorUrl.toString(), 302)
  }
  if (awaitingConfirm) {
    const confirmToken = await createAuthToken(env, {
      purpose: 'line_qr_confirm',
      code: awaitingConfirm.sessionCode,
      confirmId: awaitingConfirm.confirmId,
    })
    const confirmUrl = new URL('/api/auth/line/confirm', urlObj.origin)
    await saveReplayRedirect(db, replayKey, {
      redirectUrl: confirmUrl.toString(),
      confirmToken,
    })
    replaySaved = true
    return withClearedOAuthCookie(
      Response.redirect(confirmUrl.toString(), 302),
      urlObj,
      [buildQrConfirmCookie(urlObj, confirmToken), buildOAuthReplayCookie(urlObj, stateData.nonce)]
    )
  }
  if (stateData.qrBindId) {
    const errorUrl = new URL('/', urlObj.origin)
    errorUrl.searchParams.set(
      'line_error',
      'QR Code หมดอายุหรือไม่สามารถยืนยันการเข้าสู่ระบบได้ กรุณาสร้าง QR Code ใหม่บนคอมพิวเตอร์'
    )
    return Response.redirect(errorUrl.toString(), 302)
  }

  // Issue session token. `ver` tracks the live revocation epoch so a token
  // minted after a logout/password change is not immediately rejected.
  const ver = await getLiveTokenVersion(db, appUser.id)
  const revokedBefore = await getLiveTokenRevokedBefore(db, appUser.id)
  const token = await createAuthToken(env, {
    uid: appUser.id,
    username: appUser.username,
    role: appUser.role,
    line_user_id: appUser.line_user_id,
    ver,
  }, { minIssuedAt: revokedBefore })

  // Record login event in auditlogs
  try {
    const auditId = crypto.randomUUID ? crypto.randomUUID() : (Math.random().toString(36).slice(2) + Date.now())
    await db.prepare(`
      INSERT INTO auditlogs (id, Module, ActionType, RecordID, FieldName, OldValue, NewValue, User, Comment, created_at)
      VALUES (?, 'AUTH', 'LOGIN', ?, 'login_method', NULL, 'line_oauth', ?, 'เข้าสู่ระบบด้วย LINE OAuth สำเร็จ', datetime('now'))
    `).bind(auditId, appUser.id, appUser.full_name || appUser.line_display_name || appUser.username).run()
  } catch (auditErr) {
    console.warn('OAuth login audit log failed:', auditErr?.message)
  }

  const exchangeCode = (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}_${Math.random().toString(36).slice(2)}`)
    .replace(/-/g, '')
  await saveConfigValue(db, `line_exchange_${exchangeCode}`, {
    token,
    user: appUser,
    created_at: Date.now(),
  })

  // Redirect back to frontend with a one-time exchange code only (no bearer
  // token or profile PII in the URL/history/logs).
  const returnTo = stateData.returnTo || '/'
  const targetUrl = new URL(returnTo, urlObj.origin)
  targetUrl.searchParams.set('line_auth', 'success')
  targetUrl.searchParams.set('line_code', exchangeCode)
  await saveReplayRedirect(db, replayKey, { redirectUrl: targetUrl.toString() })
  replaySaved = true

  return withClearedOAuthCookie(
    Response.redirect(targetUrl.toString(), 302),
    urlObj,
    [buildOAuthReplayCookie(urlObj, stateData.nonce)]
  )
  } finally {
    await releaseClaimIfUnsaved()
  }
}
