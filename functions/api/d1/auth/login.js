// functions/api/d1/auth/login.js
// Cloudflare Pages Function: D1-native login (username + SHA-256 password hash stored in users table)

import { corsHeaders, jsonResponse, verifyPasswordHash, maybeRehashPassword, createAuthToken, getLiveTokenVersion, getLiveTokenRevokedBefore } from '../../_auth.js'

export async function onRequestOptions(context) {
  return new Response(null, { status: 204, headers: corsHeaders(context?.request) })
}

export async function onRequestPost(context) {
  const { request, env } = context
  const jr = (d, s) => jsonResponse(d, s, request)
  const db = env.DB || env.textileops_db

  if (!db) return jr({ ok: false, error: 'D1 Database binding (DB) not configured' }, 500)

  let body
  try {
    body = await request.json()
  } catch {
    return jr({ ok: false, error: 'Invalid JSON body' }, 400)
  }

  const username = String(body.username || '').trim().toLowerCase()
  const password = String(body.password || '')
  if (!username || !password) {
    return jr({ ok: false, error: 'กรุณากรอกชื่อผู้ใช้และรหัสผ่าน' }, 400)
  }

  try {
    const row = await db
      .prepare('SELECT id, username, full_name, role, status, permissions, password_hash, password_salt, line_user_id, line_display_name, line_picture_url FROM users WHERE username = ?')
      .bind(username)
      .first()

    const valid = row && await verifyPasswordHash(password, row.password_hash, row.password_salt)
    if (!valid) return jr({ ok: false, error: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' }, 401)
    if (row.status === 'inactive') return jr({ ok: false, error: 'บัญชีนี้ถูกปิดใช้งาน' }, 403)

    // Dual-verify migration: upgrade legacy unsalted hashes on successful login.
    await maybeRehashPassword(db, row, password)

    let permissions = {}
    try { permissions = typeof row.permissions === 'string' ? JSON.parse(row.permissions) : (row.permissions || {}) } catch {}

    const user = {
      id: row.id,
      username: row.username,
      full_name: row.full_name || row.line_display_name || row.username,
      role: row.role,
      permissions,
      line_user_id: row.line_user_id || null,
      line_display_name: row.line_display_name || null,
      line_picture_url: row.line_picture_url || null,
    }

    // `ver` must match the live revocation epoch or the new session would be
    // rejected immediately after a prior logout/password change.
    const ver = await getLiveTokenVersion(db, row.id)
    const revokedBefore = await getLiveTokenRevokedBefore(db, row.id)
    const token = await createAuthToken(
      env,
      { uid: row.id, username: row.username, role: row.role, ver },
      { minIssuedAt: revokedBefore }
    )

    // Auto-record login event in auditlogs
    try {
      const auditId = crypto.randomUUID ? crypto.randomUUID() : (Math.random().toString(36).slice(2) + Date.now())
      await db.prepare(`
        INSERT INTO auditlogs (id, Module, ActionType, RecordID, FieldName, OldValue, NewValue, User, Comment, created_at)
        VALUES (?, 'AUTH', 'LOGIN', ?, 'login_method', NULL, 'password', ?, 'เข้าสู่ระบบด้วยชื่อผู้ใช้/รหัสผ่าน สำเร็จ', datetime('now'))
      `).bind(auditId, row.id, row.full_name || row.line_display_name || row.username).run()
    } catch (auditErr) {
      console.warn('Login audit log failed:', auditErr?.message)
    }

    return jr({ ok: true, token, user })
  } catch (err) {
    console.error('Login failed:', err?.message)
    return jr({ ok: false, error: 'เกิดข้อผิดพลาดของระบบ กรุณาลองใหม่อีกครั้ง' }, 500)
  }
}
