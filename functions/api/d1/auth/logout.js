// functions/api/d1/auth/logout.js
// Cloudflare Pages Function: revoke the caller's auth session.
// Records the caller token's issued-at as users.tokens_revoked_before so tokens
// issued at/before that instant fail resolveLiveAuthUser, while newer sessions
// minted concurrently are not revoked by a late fire-and-forget logout.

import {
  corsHeaders,
  jsonResponse,
  verifyAuthToken,
  getBearerToken,
  resolveLiveAuthUser,
  normalizeTokenIssuedAt,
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

  const issuedAt = normalizeTokenIssuedAt(payload.iat)
  const expSec = Number(payload.exp)
  const legacyIssuedAt = Number.isFinite(expSec) && expSec > 0
    ? Math.max(1, (Math.floor(expSec) - 60 * 60 * 24 * 7) * 1000)
    : 0
  const cutoff = issuedAt > 0 ? issuedAt : (legacyIssuedAt > 0 ? legacyIssuedAt : Date.now())

  try {
    await db
      .prepare('UPDATE users SET tokens_revoked_before = MAX(COALESCE(tokens_revoked_before, 0), ?), updated_at = ? WHERE id = ?')
      .bind(cutoff, new Date().toISOString(), payload.uid)
      .run()
  } catch (err) {
    if (!/no such column[^]*tokens_revoked_before/i.test(String(err?.message || ''))) throw err
    // Pre-migration deployment: fall back to the legacy global token_version
    // epoch instead of silently reporting success without revoking.
    try {
      await db
        .prepare('UPDATE users SET token_version = COALESCE(token_version, 0) + 1, updated_at = ? WHERE id = ?')
        .bind(new Date().toISOString(), payload.uid)
        .run()
    } catch (legacyErr) {
      if (!/no such column[^]*token_version/i.test(String(legacyErr?.message || ''))) throw legacyErr
    }
  }

  return jr({ ok: true })
}
