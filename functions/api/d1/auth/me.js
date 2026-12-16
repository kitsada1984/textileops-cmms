// functions/api/d1/auth/me.js
// Cloudflare Pages Function: verify Bearer token and return current user info from D1

import { corsHeaders, jsonResponse, verifyAuthToken, getBearerToken, createAuthToken, getLiveTokenVersion, normalizeTokenVersion, getLiveTokenRevokedBefore, normalizeTokenIssuedAt } from '../../_auth.js'

export async function onRequestOptions(context) {
  return new Response(null, { status: 204, headers: corsHeaders(context?.request) })
}

export async function onRequestGet(context) {
  const { request, env } = context
  const jr = (d, s) => jsonResponse(d, s, request)
  const db = env.DB || env.textileops_db

  if (!db) return jr({ ok: false, error: 'D1 Database binding (DB) not configured' }, 500)

  const payload = await verifyAuthToken(env, getBearerToken(request))
  if (!payload) return jr({ ok: false, error: 'Invalid or expired token' }, 401)

  try {
    const row = await db
      .prepare('SELECT id, username, full_name, role, status, permissions, line_user_id, line_display_name, line_picture_url FROM users WHERE id = ?')
      .bind(payload.uid)
      .first()

    if (!row || row.status === 'inactive') return jr({ ok: false, error: 'User not found or inactive' }, 401)

    // Revoked tokens (password change / logout bumped users.token_version)
    // must not refresh the session; behave like an inactive user so the client
    // clears local state instead of looping on 401s.
    const liveVersion = await getLiveTokenVersion(db, payload.uid)
    const revokedBefore = await getLiveTokenRevokedBefore(db, payload.uid)
    const issuedAt = normalizeTokenIssuedAt(payload.iat)
    if (
      normalizeTokenVersion(payload.ver) !== liveVersion
      || (revokedBefore > 0 && issuedAt <= revokedBefore)
    ) {
      return jr({ ok: false, error: 'Token revoked' }, 401)
    }

    let permissions = {}
    try { permissions = typeof row.permissions === 'string' ? JSON.parse(row.permissions) : (row.permissions || {}) } catch {}

    let refreshedToken = null
    if (row.role && row.role !== payload.role) {
      try {
        refreshedToken = await createAuthToken(env, {
          uid: row.id,
          username: row.username,
          role: row.role,
          ver: liveVersion,
        }, { minIssuedAt: revokedBefore })
      } catch {}
    }

    return jr({
      ok: true,
      ...(refreshedToken ? { token: refreshedToken } : {}),
      user: {
        id: row.id,
        username: row.username,
        full_name: row.full_name || row.line_display_name || row.username,
        role: row.role,
        permissions,
        line_user_id: row.line_user_id || null,
        line_display_name: row.line_display_name || null,
        line_picture_url: row.line_picture_url || null,
      },
    })
  } catch (err) {
    return jr({ ok: false, error: err.message }, 500)
  }
}
