// functions/api/d1/auth/logout.js
// Cloudflare Pages Function: revoke the caller's auth tokens.
// Increments users.token_version so every token carrying the previous `ver`
// (including the one used for this request) fails resolveLiveAuthUser.

import {
  corsHeaders,
  jsonResponse,
  verifyAuthToken,
  getBearerToken,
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
  if (!payload?.uid) return jr({ ok: false, error: 'Invalid or expired token' }, 401)

  // Only live sessions may revoke; an already-revoked/disabled token must not
  // keep bumping the epoch (otherwise a stolen old token could DoS new sessions).
  const auth = await resolveLiveAuthUser(db, payload)
  if (!auth || auth._inactive) {
    return jr({ ok: false, error: 'Invalid or expired token' }, 401)
  }

  try {
    await db
      .prepare('UPDATE users SET token_version = COALESCE(token_version, 0) + 1, updated_at = ? WHERE id = ?')
      .bind(new Date().toISOString(), payload.uid)
      .run()
  } catch (err) {
    // Pre-migration deployment: revocation is unavailable, but logout must
    // still succeed so the client can clear its local session.
    if (!/no such column[^]*token_version/i.test(String(err?.message || ''))) throw err
  }

  return jr({ ok: true })
}
