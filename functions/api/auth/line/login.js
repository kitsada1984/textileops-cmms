// functions/api/auth/line/login.js
// Cloudflare Pages Function: Initiate LINE Login (QR Bot Session + OAuth 2.1 + Magic Link Exchange)

import { corsHeaders, jsonResponse, createAuthToken, verifyAuthToken, getLiveTokenVersion, getLiveTokenRevokedBefore } from '../../_auth.js'
import { upsertLineUserInDb } from '../../line-webhook.js'
import {
  QR_SESSION_TTL_MS,
  INACTIVE_LINE_USER_MESSAGE,
  DENIED_QR_MESSAGE,
  isSessionTimestampExpired,
  qrSessionKey,
  qrBindKey,
  generateOpaqueToken,
  secureTokenEquals,
} from './qrSession.js'
import { getLineDb, getConfigValue, saveConfigValue, deleteConfigValue } from './_lineStore.js'

function generateShortCode(len = 6) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let out = ''
  if (globalThis.crypto?.getRandomValues) {
    const bytes = new Uint8Array(len)
    globalThis.crypto.getRandomValues(bytes)
    for (let i = 0; i < len; i++) out += chars.charAt(bytes[i] % chars.length)
    return out
  }
  for (let i = 0; i < len; i++) {
    out += chars.charAt(Math.floor(Math.random() * chars.length))
  }
  return out
}

function firstTrimmed(...values) {
  for (const v of values) {
    const trimmed = String(v ?? '').trim()
    if (trimmed) return trimmed
  }
  return ''
}

function buildOAuthStateCookie(urlObj, nonce) {
  return `line_oauth_state=${encodeURIComponent(nonce)}; HttpOnly; SameSite=Lax; Path=/api/auth/line; Max-Age=600${urlObj.protocol === 'https:' ? '; Secure' : ''}`
}

export async function onRequestOptions(context) {
  return new Response(null, { status: 204, headers: corsHeaders(context?.request) })
}

const USER_SESSION_COLS = 'id, username, full_name, role, status, permissions, line_user_id, line_display_name, line_picture_url'

async function resolveSessionUser(db, sessionUser) {
  if (!db || !sessionUser) return sessionUser || null
  let activeUser = null
  if (sessionUser.id) {
    activeUser = await db.prepare(`SELECT ${USER_SESSION_COLS} FROM users WHERE id = ?`).bind(sessionUser.id).first()
  }
  if (!activeUser && sessionUser.line_user_id) {
    activeUser = await db.prepare(`SELECT ${USER_SESSION_COLS} FROM users WHERE line_user_id = ?`).bind(sessionUser.line_user_id).first()
  }
  if (!activeUser && sessionUser.line_user_id) {
    const lineSettings = (await getConfigValue(db, 'line_settings')) || {}
    activeUser = await upsertLineUserInDb(
      db,
      {
        userId: sessionUser.line_user_id,
        displayName: sessionUser.full_name || sessionUser.line_display_name || sessionUser.username,
        pictureUrl: sessionUser.line_picture_url || null,
      },
      lineSettings
    )
  }
  if (activeUser && typeof activeUser.permissions === 'string') {
    try { activeUser.permissions = JSON.parse(activeUser.permissions) } catch {}
  }
  return activeUser || sessionUser
}

async function consumeQrSession(db, sessionKey) {
  if (db && typeof db.prepare === 'function') {
    const delRes = await db.prepare('DELETE FROM appconfigs WHERE key = ?').bind(sessionKey).run()
    return !(delRes?.meta && typeof delRes.meta.changes === 'number' && delRes.meta.changes === 0)
  }
  await deleteConfigValue(db, sessionKey)
  return true
}

async function handleCheckSession(db, checkSession, pollSecret, request, env) {
  const sessionKey = qrSessionKey(checkSession)
  const sessionData = await getConfigValue(db, sessionKey)
  if (!sessionData) {
    return jsonResponse({ ok: false, status: 'expired' }, 404, request)
  }
  const deleteBoundKey = async () => {
    if (sessionData?.bind_id) await deleteConfigValue(db, qrBindKey(sessionData.bind_id))
  }
  if (isSessionTimestampExpired(sessionData.created_at, QR_SESSION_TTL_MS)) {
    await deleteConfigValue(db, sessionKey)
    await deleteBoundKey()
    return jsonResponse({ ok: false, status: 'expired' }, 410, request)
  }
  const storedPollSecret = String(sessionData.poll_secret || '')
  if (!storedPollSecret || !secureTokenEquals(pollSecret, storedPollSecret)) {
    return jsonResponse(
      { ok: false, status: 'forbidden', error: 'รหัสตรวจสอบเซสชัน QR ไม่ถูกต้อง กรุณาสร้าง QR Code ใหม่' },
      403,
      request
    )
  }
  if (sessionData.status === 'inactive') {
    const consumed = await consumeQrSession(db, sessionKey)
    if (!consumed) {
      return jsonResponse({ ok: false, status: 'expired' }, 404, request)
    }
    await deleteBoundKey()
    return jsonResponse(
      { ok: false, status: 'inactive', error: sessionData.error || INACTIVE_LINE_USER_MESSAGE },
      403,
      request
    )
  }
  if (sessionData.status === 'denied') {
    const consumed = await consumeQrSession(db, sessionKey)
    if (!consumed) {
      return jsonResponse({ ok: false, status: 'expired' }, 404, request)
    }
    await deleteBoundKey()
    return jsonResponse(
      { ok: false, status: 'denied', error: sessionData.error || DENIED_QR_MESSAGE },
      403,
      request
    )
  }
  if (sessionData.status === 'awaiting_confirm') {
    return jsonResponse({ ok: true, status: 'awaiting_confirm' }, 200, request)
  }
  if (sessionData.status !== 'authenticated' || !sessionData.user) {
    return jsonResponse({ ok: true, status: 'pending' }, 200, request)
  }

  let finalUser = sessionData.user
  try {
    finalUser = await resolveSessionUser(db, sessionData.user)
  } catch (checkErr) {
    console.warn('Session user verification error:', checkErr?.message)
  }

  // Consume once authenticated so the bearer token is never re-fetchable for 10 minutes
  const consumed = await consumeQrSession(db, sessionKey)
  if (!consumed) {
    return jsonResponse({ ok: false, status: 'expired' }, 404, request)
  }
  await deleteBoundKey()

  if (finalUser?.status === 'inactive') {
    return jsonResponse(
      { ok: false, status: 'inactive', error: INACTIVE_LINE_USER_MESSAGE },
      403,
      request,
    )
  }

  const liveVersion = await getLiveTokenVersion(db, finalUser.id)
  const revokedBefore = await getLiveTokenRevokedBefore(db, finalUser.id)
  const freshToken = await createAuthToken(env, {
    uid: finalUser.id,
    username: finalUser.username,
    role: finalUser.role,
    line_user_id: finalUser.line_user_id,
    ver: liveVersion,
  }, { minIssuedAt: revokedBefore })

  return jsonResponse({
    ok: true,
    status: 'authenticated',
    token: freshToken,
    user: finalUser,
    returnTo: sessionData.returnTo || '/',
  }, 200, request)
}

export async function onRequestGet(context) {
  const { request, env } = context
  const db = getLineDb(env)
  const urlObj = new URL(request.url)
  const lineSettings = (await getConfigValue(db, 'line_settings')) || {}

  if (lineSettings.login_enabled === false || lineSettings.login_enabled === 'false') {
    const msg = 'LINE Login ถูกปิดใช้งานโดยผู้ดูแลระบบ'
    const checkSession = urlObj.searchParams.get('check_session')
    if (checkSession || urlObj.searchParams.get('format') === 'json') {
      return jsonResponse({ ok: false, error: msg }, 403, request)
    }
    const errUrl = new URL('/', urlObj.origin)
    errUrl.searchParams.set('line_error', msg)
    return Response.redirect(errUrl.toString(), 302)
  }

  // QR/OAuth handoff: the QR encodes this same-origin URL so the scanning
  // device receives the HttpOnly state cookie before redirecting to LINE.
  const resumeState = urlObj.searchParams.get('resume_state')?.trim()
  if (resumeState) {
    const stateData = await verifyAuthToken(env, resumeState)
    if (!stateData || stateData.purpose !== 'line_login_state' || !stateData.nonce) {
      const errUrl = new URL('/', urlObj.origin)
      errUrl.searchParams.set('line_error', 'เซสชันการยืนยันตัวตนหมดอายุหรือไม่ถูกต้อง (CSRF Failed) กรุณาลองใหม่อีกครั้ง')
      return Response.redirect(errUrl.toString(), 302)
    }
    const resumeChannelId = firstTrimmed(
      lineSettings.login_channel_id,
      lineSettings.channel_id,
      env?.LINE_LOGIN_CHANNEL_ID,
      env?.LINE_CHANNEL_ID
    )
    if (!resumeChannelId) {
      const errUrl = new URL('/', urlObj.origin)
      errUrl.searchParams.set('line_error', 'ยังไม่ได้ตั้งค่า LINE Login Channel ID')
      return Response.redirect(errUrl.toString(), 302)
    }
    const configuredResumeCallback = lineSettings.login_callback_url?.trim()
    const resumeRedirectUri = configuredResumeCallback || `${urlObj.origin}/api/auth/line/callback`
    const resumeAuthUrl = new URL('https://access.line.me/oauth2/v2.1/authorize')
    resumeAuthUrl.searchParams.set('response_type', 'code')
    resumeAuthUrl.searchParams.set('client_id', resumeChannelId)
    resumeAuthUrl.searchParams.set('redirect_uri', resumeRedirectUri)
    resumeAuthUrl.searchParams.set('state', resumeState)
    resumeAuthUrl.searchParams.set('scope', 'profile openid')
    resumeAuthUrl.searchParams.set('bot_prompt', 'normal')
    const resumeResponse = Response.redirect(resumeAuthUrl.toString(), 302)
    const resumeHeaders = new Headers(resumeResponse.headers)
    resumeHeaders.append('Set-Cookie', buildOAuthStateCookie(urlObj, stateData.nonce))
    return new Response(resumeResponse.body, {
      status: resumeResponse.status,
      statusText: resumeResponse.statusText,
      headers: resumeHeaders,
    })
  }

  // 1. Poll session status for QR Code auto-login on PC / Browser
  const checkSession = urlObj.searchParams.get('check_session')?.trim()?.toUpperCase()
  if (checkSession) {
    const pollSecret = request?.headers?.get?.('x-qr-poll-secret')?.trim() || ''
    return handleCheckSession(db, checkSession, pollSecret, request, env)
  }

  // 2. Magic Link exchange (when user taps "เข้าสู่ระบบทันที" button inside LINE chat on mobile)
  const magicToken = urlObj.searchParams.get('magic_token')?.trim()
  if (magicToken) {
    const magicKey = `line_magic_${magicToken}`
    let magicData = null
    if (db && typeof db.prepare === 'function') {
      try {
        const deletedRow = await db.prepare('DELETE FROM appconfigs WHERE key = ? RETURNING value').bind(magicKey).first()
        if (deletedRow?.value) {
          try { magicData = JSON.parse(deletedRow.value) } catch { magicData = deletedRow.value }
        }
      } catch (magicConsumeErr) {
        console.warn('Magic link consume failed:', magicConsumeErr?.message)
        const errUrl = new URL('/', urlObj.origin)
        errUrl.searchParams.set('line_error', 'ไม่สามารถยืนยันรหัสเข้าสู่ระบบได้ กรุณาลองใหม่อีกครั้ง')
        return Response.redirect(errUrl.toString(), 302)
      }
    }
    const isExpired = isSessionTimestampExpired(magicData?.created_at, 15 * 60 * 1000)
    if (!magicData || magicData.consumed || isExpired || !magicData.token || !magicData.user) {
      const errUrl = new URL('/', urlObj.origin)
      errUrl.searchParams.set('line_error', 'ลิงก์เข้าสู่ระบบหมดอายุ กรุณาสแกน QR Code หรือกดเข้าสู่ระบบใหม่อีกครั้ง')
      return Response.redirect(errUrl.toString(), 302)
    }

    let activeUser = null
    try {
      if (magicData.user.id) {
        activeUser = await db
          .prepare('SELECT id, username, full_name, role, status, permissions, line_user_id, line_display_name, line_picture_url FROM users WHERE id = ?')
          .bind(magicData.user.id)
          .first()
      }
      if (!activeUser && magicData.user.line_user_id) {
        activeUser = await db
          .prepare('SELECT id, username, full_name, role, status, permissions, line_user_id, line_display_name, line_picture_url FROM users WHERE line_user_id = ?')
          .bind(magicData.user.line_user_id)
          .first()
      }
      if (!activeUser && magicData.user.line_user_id) {
        // User was deleted - auto re-provision user now!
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
    } catch (e) {
      console.warn('Magic link user verify error:', e?.message)
    }

    const appUser = activeUser || magicData.user
    if (appUser.status === 'inactive') {
      const errUrl = new URL('/', urlObj.origin)
      errUrl.searchParams.set('line_error', 'บัญชีผู้ใช้นี้ถูกระงับการใช้งาน กรุณาติดต่อผู้ดูแลระบบ')
      return Response.redirect(errUrl.toString(), 302)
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

    const exchangeCode = (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}_${Math.random().toString(36).slice(2)}`)
      .replace(/-/g, '')
    await saveConfigValue(db, `line_exchange_${exchangeCode}`, {
      token: freshToken,
      user: appUser,
      created_at: Date.now(),
    })

    const targetUrl = new URL(magicData.returnTo || '/', urlObj.origin)
    targetUrl.searchParams.set('line_auth', 'success')
    targetUrl.searchParams.set('line_code', exchangeCode)
    return Response.redirect(targetUrl.toString(), 302)
  }

  // 3. Retrieve LINE configuration from D1 appconfigs or Cloudflare Env
  const channelId = firstTrimmed(
    lineSettings.login_channel_id,
    lineSettings.channel_id,
    env?.LINE_LOGIN_CHANNEL_ID,
    env?.LINE_CHANNEL_ID
  )

  const rawReturnTo = urlObj.searchParams.get('return_to') || '/'
  let returnTo = '/'
  try {
    const parsedReturn = new URL(rawReturnTo, urlObj.origin)
    if (parsedReturn.origin === urlObj.origin) {
      returnTo = `${parsedReturn.pathname}${parsedReturn.search}${parsedReturn.hash}` || '/'
    }
  } catch {
    returnTo = '/'
  }

  // Create a 6-digit session code for Webhook / QR Login via LINE Official Account (@418mmtcs)
  const sessionCode = generateShortCode(6)
  const formatJson = urlObj.searchParams.get('format') === 'json'

  // Determine if we should use LINE OA Bot QR/Deep-link login (works immediately with Messaging API Channel 2010027205 / @418mmtcs)
  const botBasicId = lineSettings.bot_basic_id || '@418mmtcs'
  const useBotLogin =
    lineSettings.login_mode !== 'oauth_only' &&
    (channelId === '2010027205' || Boolean(lineSettings.channel_access_token) || !channelId)

  if (useBotLogin) {
    const bindQrSession = formatJson && urlObj.searchParams.get('bind_session') !== '0'
    const botPollSecret = bindQrSession ? generateOpaqueToken(24) : ''
    // Redirect-only and mobile direct bot flows have no desktop polling. Do not
    // create a pollable session for them; the webhook replies with the magic
    // login link so the mobile device signs in directly.
    if (botPollSecret) {
      await saveConfigValue(db, qrSessionKey(sessionCode), {
        code: sessionCode,
        status: 'pending',
        returnTo,
        created_at: Date.now(),
        poll_secret: botPollSecret,
      })
    }
    // Keep the prefilled message short ASCII-only: a long percent-encoded
    // Thai text balloons the QR to 200+ chars and makes it hard to scan
    // from a screen. The webhook only needs the #CODE to match the session.
    const loginText = `TextileOps #${sessionCode}`
    const botDeepLink = `https://line.me/R/oaMessage/${encodeURIComponent(botBasicId)}/?${encodeURIComponent(loginText)}`

    if (formatJson) {
      return jsonResponse({
        ok: true,
        mode: 'bot_qr',
        session_code: sessionCode,
        poll_secret: botPollSecret,
        bot_basic_id: botBasicId,
        url: botDeepLink,
        channel_id: channelId || '2010027205',
      }, 200, request)
    }

    return Response.redirect(botDeepLink, 302)
  }

  // Fallback: Standard OAuth 2.1 flow if a separate OAuth-only channel is explicitly configured
  const configuredCallback = lineSettings.login_callback_url?.trim()
  const redirectUri = configuredCallback || `${urlObj.origin}/api/auth/line/callback`

  const nonce = crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2)
  const bindQrSession = formatJson && urlObj.searchParams.get('bind_session') !== '0'
  const createdAt = Date.now()
  const pollSecret = bindQrSession ? generateOpaqueToken(24) : ''
  const bindId = bindQrSession ? generateOpaqueToken(24) : ''
  await saveConfigValue(db, qrSessionKey(sessionCode), {
    code: sessionCode,
    status: 'pending',
    returnTo,
    created_at: createdAt,
    ...(bindQrSession ? { poll_secret: pollSecret, bind_id: bindId } : {}),
  })
  if (bindQrSession) {
    await saveConfigValue(db, qrBindKey(bindId), { code: sessionCode, created_at: createdAt })
  }
  const state = await createAuthToken(env, {
    purpose: 'line_login_state',
    nonce,
    returnTo,
    ...(bindQrSession ? { qrBindId: bindId } : {}),
  })
  const stateCookie = buildOAuthStateCookie(urlObj, nonce)
  const withStateCookie = (response) => {
    const headers = new Headers(response.headers)
    headers.append('Set-Cookie', stateCookie)
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    })
  }

  const lineAuthUrl = new URL('https://access.line.me/oauth2/v2.1/authorize')
  lineAuthUrl.searchParams.set('response_type', 'code')
  lineAuthUrl.searchParams.set('client_id', channelId)
  lineAuthUrl.searchParams.set('redirect_uri', redirectUri)
  lineAuthUrl.searchParams.set('state', state)
  lineAuthUrl.searchParams.set('scope', 'profile openid')
  lineAuthUrl.searchParams.set('bot_prompt', 'normal')

  if (formatJson) {
    const handoffUrl = new URL('/api/auth/line/login', urlObj.origin)
    handoffUrl.searchParams.set('resume_state', state)
    return withStateCookie(jsonResponse({
      ok: true,
      mode: 'oauth',
      session_code: sessionCode,
      ...(bindQrSession ? { poll_secret: pollSecret } : {}),
      url: handoffUrl.toString(),
      state,
      redirect_uri: redirectUri,
      channel_id: channelId,
    }, 200, request))
  }

  return withStateCookie(Response.redirect(lineAuthUrl.toString(), 302))
}
