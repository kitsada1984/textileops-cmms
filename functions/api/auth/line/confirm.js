// functions/api/auth/line/confirm.js
// Phone-side confirmation page for desktop LINE QR login. The callback marks
// the pending QR session as awaiting_confirm and redirects the phone here with
// a short-lived HttpOnly cookie; the desktop receives a bearer token only after
// the phone explicitly confirms.

import { verifyAuthToken } from '../../_auth.js'
import {
  DENIED_QR_MESSAGE,
  QR_CONFIRM_COOKIE,
  qrSessionKey,
  qrBindKey,
  readCookieValue,
  normalizeQrSessionCode,
  buildConfirmedQrSession,
  buildDeniedQrSession,
  isQrSessionAwaitingConfirm,
  clearQrConfirmCookie,
  buildQrConfirmCookie,
} from './qrSession.js'
import { getLineDb, getConfigRecord, saveConfigValueCas, deleteConfigValue } from './_lineStore.js'

const HTML_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'Pragma': 'no-cache',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'",
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function htmlResponse(bodyHtml, status = 200, extraHeaders = {}) {
  const html = `<!doctype html>
<html lang="th">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>ยืนยันการเข้าสู่ระบบ - TextileOps CMMS</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 20px; background: #0f172a; color: #e2e8f0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
  .card { width: 100%; max-width: 420px; background: #1e293b; border: 1px solid #334155; border-radius: 20px; padding: 28px 24px; box-shadow: 0 20px 50px rgba(0, 0, 0, 0.35); }
  .brand { color: #34d399; font-size: 12px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; margin-bottom: 18px; }
  h1 { margin: 0 0 12px; font-size: 20px; line-height: 1.35; color: #f8fafc; }
  p { margin: 0 0 12px; font-size: 14px; line-height: 1.65; color: #cbd5e1; }
  .code { margin: 16px 0; padding: 14px; border-radius: 14px; background: rgba(6, 199, 85, 0.14); border: 1px solid rgba(6, 199, 85, 0.4); text-align: center; font-size: 26px; font-weight: 800; letter-spacing: 0.16em; color: #6ee7b7; }
  .account { margin: 0 0 16px; font-size: 13px; color: #94a3b8; }
  .warn { margin-top: 16px; padding: 10px 12px; border-radius: 12px; background: rgba(245, 158, 11, 0.12); border: 1px solid rgba(245, 158, 11, 0.3); font-size: 12px; color: #fcd34d; line-height: 1.6; }
  form { display: flex; flex-direction: column; gap: 10px; margin-top: 18px; }
  button { width: 100%; border: 0; border-radius: 14px; padding: 13px 16px; font-size: 14px; font-weight: 700; cursor: pointer; }
  button.primary { background: #06c755; color: #ffffff; }
  button.secondary { background: #334155; color: #e2e8f0; }
</style>
</head>
<body>
<main class="card">
<div class="brand">Gemma Knits · TextileOps CMMS</div>
${bodyHtml}
</main>
</body>
</html>`
  const headers = new Headers(HTML_HEADERS)
  for (const [key, value] of Object.entries(extraHeaders)) headers.set(key, value)
  return new Response(html, { status, headers })
}

function messagePage(title, message) {
  return `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>`
}

function renderConfirmPage({ code }, session) {
  const displayName =
    session.user?.full_name ||
    session.user?.line_display_name ||
    session.user?.username ||
    'ผู้ใช้ LINE'
  return `<h1>ยืนยันการเข้าสู่ระบบ</h1>
<p>มีคำขอเข้าสู่ระบบ TextileOps CMMS บนคอมพิวเตอร์จากบัญชี LINE นี้</p>
<div class="code">#${escapeHtml(code)}</div>
<p class="account">บัญชี: ${escapeHtml(displayName)}</p>
<p>ตรวจสอบว่ารหัสด้านบนตรงกับรหัสบนหน้าจอคอมพิวเตอร์ แล้วกด “ยืนยันการเข้าสู่ระบบ”</p>
<form method="POST" action="/api/auth/line/confirm">
<button type="submit" name="action" value="confirm" class="primary">ยืนยันการเข้าสู่ระบบ</button>
<button type="submit" name="action" value="cancel" class="secondary">ยกเลิก</button>
</form>
<p class="warn">หากคุณไม่ได้เป็นผู้เริ่มเข้าสู่ระบบบนคอมพิวเตอร์ ให้กดยกเลิก</p>`
}

function renderResultPage(title, message) {
  return `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>`
}

async function readConfirmToken(env, rawToken) {
  const token = String(rawToken || '').trim()
  if (!token) return null
  const tokenData = await verifyAuthToken(env, token)
  if (!tokenData || tokenData.purpose !== 'line_qr_confirm') return null
  const code = normalizeQrSessionCode(tokenData.code)
  if (!code) return null
  const confirmId = String(tokenData.confirmId || '').trim()
  if (!confirmId) return null
  return { code, confirmId, flow: tokenData.flow }
}

async function loadConfirmSession(db, tokenData) {
  if (!db || typeof db.prepare !== 'function') return null
  const sessionKey = qrSessionKey(tokenData.code)
  const record = await getConfigRecord(db, sessionKey, { throwOnError: true })
  if (!record || !isQrSessionAwaitingConfirm(record.value, {
    code: tokenData.code,
    confirmId: tokenData.confirmId,
  })) {
    return null
  }
  return { session: record.value, sessionKey, rawValue: record.rawValue }
}

async function readFormAction(request) {
  try {
    const form = await request.formData()
    return String(form?.get?.('action') || '').trim().toLowerCase()
  } catch {
    try {
      const params = new URLSearchParams(await request.text())
      return String(params.get('action') || '').trim().toLowerCase()
    } catch {
      return ''
    }
  }
}

async function recordConfirmAudit(db, user) {
  if (!user?.id) return
  try {
    const auditId = crypto.randomUUID ? crypto.randomUUID() : (Math.random().toString(36).slice(2) + Date.now())
    await db.prepare(`
      INSERT INTO auditlogs (id, Module, ActionType, RecordID, FieldName, OldValue, NewValue, User, Comment, created_at)
      VALUES (?, 'AUTH', 'LOGIN', ?, 'login_method', NULL, 'line_qr_confirm', ?, 'ยืนยันการเข้าสู่ระบบด้วย LINE QR บนมือถือสำเร็จ', datetime('now'))
    `).bind(
      auditId,
      user.id,
      user.full_name || user.line_display_name || user.username || ''
    ).run()
  } catch (auditErr) {
    console.warn('LINE QR confirm audit log failed:', auditErr?.message)
  }
}

export async function onRequestGet(context) {
  const { request, env } = context
  const db = getLineDb(env)
  if (!db) {
    return htmlResponse(messagePage('ไม่สามารถยืนยันการเข้าสู่ระบบได้', 'ไม่พบการเชื่อมต่อฐานข้อมูล'), 500)
  }
  const urlObj = new URL(request.url)
  const cookieToken = readCookieValue(request, QR_CONFIRM_COOKIE)
  const queryToken = urlObj.searchParams.get('token')?.trim() || ''
  const rawToken = cookieToken || queryToken
  const tokenData = await readConfirmToken(env, rawToken)
  if (!cookieToken && queryToken && (!tokenData || tokenData.flow !== 'bot')) {
    return htmlResponse(
      messagePage(
        'ไม่สามารถยืนยันการเข้าสู่ระบบได้',
        'ลิงก์ยืนยันไม่ถูกต้องหรือหมดอายุแล้ว กรุณาสร้าง QR Code ใหม่อีกครั้งบนคอมพิวเตอร์'
      ),
      400
    )
  }
  if (cookieToken && tokenData) {
    // Normal page load with the HttpOnly cookie.
  } else if (queryToken && tokenData && tokenData.flow === 'bot') {
    // The bot-QR webhook can only reply with a URL (no Set-Cookie on the LINE
    // side). Exchange the one-time URL token for the HttpOnly cookie before
    // rendering, so the confirmation form never relies on a URL token.
    const redirectUrl = new URL('/api/auth/line/confirm', urlObj.origin)
    return new Response(null, {
      status: 302,
      headers: {
        Location: redirectUrl.toString(),
        'Set-Cookie': buildQrConfirmCookie(urlObj, queryToken),
        'Cache-Control': 'no-store',
      },
    })
  }
  if (!tokenData) {
    return htmlResponse(
      messagePage(
        'ไม่สามารถยืนยันการเข้าสู่ระบบได้',
        'ลิงก์ยืนยันไม่ถูกต้องหรือหมดอายุแล้ว กรุณาสร้าง QR Code ใหม่อีกครั้งบนคอมพิวเตอร์'
      ),
      400
    )
  }
  let found
  try {
    found = await loadConfirmSession(db, tokenData)
  } catch (readErr) {
    console.warn('LINE QR confirmation read failed:', readErr?.message)
    return htmlResponse(
      messagePage('ไม่สามารถยืนยันการเข้าสู่ระบบได้', 'ไม่สามารถตรวจสอบคำขอยืนยันได้ กรุณาลองใหม่อีกครั้ง'),
      503
    )
  }
  if (!found) {
    return htmlResponse(
      messagePage(
        'ไม่สามารถยืนยันการเข้าสู่ระบบได้',
        'คำขอยืนยันนี้หมดอายุหรือถูกใช้งานไปแล้ว กรุณาสร้าง QR Code ใหม่อีกครั้งบนคอมพิวเตอร์'
      ),
      410
    )
  }
  return htmlResponse(renderConfirmPage(tokenData, found.session), 200)
}

export async function onRequestPost(context) {
  const { request, env } = context
  const urlObj = new URL(request.url)
  const db = getLineDb(env)
  if (!db) {
    return htmlResponse(messagePage('ไม่สามารถยืนยันการเข้าสู่ระบบได้', 'ไม่พบการเชื่อมต่อฐานข้อมูล'), 500)
  }
  const rawToken = readCookieValue(request, QR_CONFIRM_COOKIE)
  const tokenData = await readConfirmToken(env, rawToken)
  if (!tokenData) {
    return htmlResponse(
      messagePage(
        'ไม่สามารถยืนยันการเข้าสู่ระบบได้',
        'ลิงก์ยืนยันไม่ถูกต้องหรือหมดอายุแล้ว กรุณาสร้าง QR Code ใหม่อีกครั้งบนคอมพิวเตอร์'
      ),
      400
    )
  }
  const action = await readFormAction(request)
  if (action !== 'confirm' && action !== 'cancel') {
    return htmlResponse(messagePage('คำขอไม่ถูกต้อง', 'กรุณาเลือกยืนยันหรือยกเลิกการเข้าสู่ระบบ'), 400)
  }
  let found
  try {
    found = await loadConfirmSession(db, tokenData)
  } catch (readErr) {
    console.warn('LINE QR confirmation read failed:', readErr?.message)
    return htmlResponse(
      messagePage('ไม่สามารถบันทึกผลการยืนยันได้', 'ไม่สามารถตรวจสอบคำขอยืนยันได้ กรุณาลองใหม่อีกครั้ง'),
      503
    )
  }
  if (!found) {
    return htmlResponse(
      messagePage(
        'ไม่สามารถยืนยันการเข้าสู่ระบบได้',
        'คำขอยืนยันนี้หมดอายุหรือถูกใช้งานไปแล้ว กรุณาสร้าง QR Code ใหม่อีกครั้งบนคอมพิวเตอร์'
      ),
      410,
      { 'Set-Cookie': clearQrConfirmCookie(urlObj) }
    )
  }

  const now = Date.now()
  const updatedSession = action === 'cancel'
    ? buildDeniedQrSession(found.session, {
        code: tokenData.code,
        confirmId: tokenData.confirmId,
        error: DENIED_QR_MESSAGE,
        now,
      })
    : buildConfirmedQrSession(found.session, {
        code: tokenData.code,
        confirmId: tokenData.confirmId,
        now,
      })
  if (!updatedSession) {
    return htmlResponse(
      messagePage(
        'ไม่สามารถยืนยันการเข้าสู่ระบบได้',
        'คำขอยืนยันนี้หมดอายุหรือถูกใช้งานไปแล้ว กรุณาสร้าง QR Code ใหม่อีกครั้งบนคอมพิวเตอร์'
      ),
      410,
      { 'Set-Cookie': clearQrConfirmCookie(urlObj) }
    )
  }

  let saved
  try {
    saved = await saveConfigValueCas(db, found.sessionKey, found.rawValue, updatedSession)
  } catch (saveErr) {
    console.warn('LINE QR confirmation save failed:', saveErr?.message)
    return htmlResponse(
      messagePage(
        'ไม่สามารถบันทึกผลการยืนยันได้',
        'กรุณาลองใหม่อีกครั้ง หรือสร้าง QR Code ใหม่บนคอมพิวเตอร์'
      ),
      500
    )
  }
  if (!saved) {
    return htmlResponse(
      messagePage(
        'ไม่สามารถยืนยันการเข้าสู่ระบบได้',
        'คำขอยืนยันนี้หมดอายุหรือถูกใช้งานไปแล้ว กรุณาสร้าง QR Code ใหม่อีกครั้งบนคอมพิวเตอร์'
      ),
      410,
      { 'Set-Cookie': clearQrConfirmCookie(urlObj) }
    )
  }
  if (found.session.bind_id) {
    await deleteConfigValue(db, qrBindKey(found.session.bind_id))
  }
  const clearedCookie = { 'Set-Cookie': clearQrConfirmCookie(urlObj) }

  if (action === 'cancel') {
    return htmlResponse(
      renderResultPage(
        'ยกเลิกการเข้าสู่ระบบแล้ว',
        'คอมพิวเตอร์จะไม่ได้รับการเข้าสู่ระบบ คุณสามารถปิดหน้านี้ได้'
      ),
      200,
      clearedCookie
    )
  }
  await recordConfirmAudit(db, updatedSession.user)
  return htmlResponse(
    renderResultPage(
      'ยืนยันการเข้าสู่ระบบสำเร็จ',
      'คุณสามารถกลับไปใช้งานต่อบนคอมพิวเตอร์ได้เลย'
    ),
    200,
    clearedCookie
  )
}
