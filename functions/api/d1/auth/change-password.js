// functions/api/d1/auth/change-password.js
// Cloudflare Pages Function: change own password (requires valid Bearer token)

import { corsHeaders, jsonResponse, verifyPasswordHash, hashPassword, verifyAuthToken, getBearerToken } from '../../_auth.js'

export async function onRequestOptions(context) {
  return new Response(null, { status: 204, headers: corsHeaders(context?.request) })
}

export async function onRequestPost(context) {
  const { request, env } = context
  const jr = (d, s) => jsonResponse(d, s, request)
  const db = env.DB || env.textileops_db

  if (!db) return jr({ ok: false, error: 'D1 Database binding (DB) not configured' }, 500)

  const payload = await verifyAuthToken(env, getBearerToken(request))
  if (!payload) return jr({ ok: false, error: 'Invalid or expired token' }, 401)

  let body
  try {
    body = await request.json()
  } catch {
    return jr({ ok: false, error: 'Invalid JSON body' }, 400)
  }

  const currentPassword = String(body.currentPassword || '')
  const newPassword = String(body.newPassword || '')
  if (newPassword.length < 6) return jr({ ok: false, error: 'รหัสผ่านใหม่ต้องมีอย่างน้อย 6 ตัวอักษร' }, 400)

  try {
    const row = await db
      .prepare('SELECT id, status, password_hash, password_salt FROM users WHERE id = ?')
      .bind(payload.uid)
      .first()

    if (row?.status === 'inactive') {
      return jr({ ok: false, error: 'บัญชีผู้ใช้นี้ถูกระงับการใช้งาน' }, 403)
    }

    const currentValid = row && await verifyPasswordHash(currentPassword, row.password_hash, row.password_salt)
    if (!currentValid) return jr({ ok: false, error: 'รหัสผ่านปัจจุบันไม่ถูกต้อง' }, 401)

    const upgraded = await hashPassword(newPassword)
    await db
      .prepare('UPDATE users SET password_hash = ?, password_salt = ?, updated_at = ? WHERE id = ?')
      .bind(upgraded.hash, upgraded.salt, new Date().toISOString(), payload.uid)
      .run()

    return jr({ ok: true })
  } catch (err) {
    return jr({ ok: false, error: err.message }, 500)
  }
}
