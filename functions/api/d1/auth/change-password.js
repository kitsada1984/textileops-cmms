// functions/api/d1/auth/change-password.js
// Cloudflare Pages Function: change own password (requires valid Bearer token)

import {
  corsHeaders,
  jsonResponse,
  verifyPasswordHash,
  hashPassword,
  verifyAuthToken,
  getBearerToken,
  createAuthToken,
  getLiveTokenVersion,
  getLiveTokenRevokedBefore,
  resolveLiveAuthUser,
} from '../../_auth.js'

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

  // A token revoked by logout / a previous password change must not be able
  // to rotate credentials and mint a fresh session.
  const liveAuth = await resolveLiveAuthUser(db, payload)
  if (!liveAuth || liveAuth._inactive) {
    return jr({ ok: false, error: 'Token revoked' }, 401)
  }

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
      .prepare('SELECT id, username, role, status, password_hash, password_salt FROM users WHERE id = ?')
      .bind(payload.uid)
      .first()

    if (row?.status === 'inactive') {
      return jr({ ok: false, error: 'บัญชีผู้ใช้นี้ถูกระงับการใช้งาน' }, 403)
    }

    const currentValid = row && await verifyPasswordHash(currentPassword, row.password_hash, row.password_salt)
    if (!currentValid) return jr({ ok: false, error: 'รหัสผ่านปัจจุบันไม่ถูกต้อง' }, 401)

    const upgraded = await hashPassword(newPassword)
    const now = new Date().toISOString()
    let effectiveVersion = 0
    try {
      await db
        .prepare('UPDATE users SET password_hash = ?, password_salt = ?, token_version = COALESCE(token_version, 0) + 1, updated_at = ? WHERE id = ?')
        .bind(upgraded.hash, upgraded.salt, now, payload.uid)
        .run()
      effectiveVersion = await getLiveTokenVersion(db, payload.uid)
    } catch (err) {
      // Pre-migration deployment: keep password changes working, but issue a
      // version-0 token so it remains valid once the column is added.
      if (!/no such column[^]*token_version/i.test(String(err?.message || ''))) throw err
      effectiveVersion = 0
      await db
        .prepare('UPDATE users SET password_hash = ?, password_salt = ?, updated_at = ? WHERE id = ?')
        .bind(upgraded.hash, upgraded.salt, now, payload.uid)
        .run()
    }

    // Bump the revocation epoch and hand the caller a fresh token so the
    // current session survives while every other session is invalidated.
    const revokedBefore = await getLiveTokenRevokedBefore(db, payload.uid)
    const token = await createAuthToken(env, {
      uid: payload.uid,
      username: row.username,
      role: row.role,
      ver: effectiveVersion,
    }, { minIssuedAt: revokedBefore })

    return jr({ ok: true, token })
  } catch (err) {
    return jr({ ok: false, error: err.message }, 500)
  }
}
