// functions/api/_auth.js
// Shared auth helpers for D1 API endpoints.
// NOTE: files starting with underscore are NOT routed by Pages Functions — safe as a library module.

export const ALLOWED_ORIGINS = [
  'https://textileops-cmms.pages.dev',
  'https://textileops-cmms.vercel.app',
  'http://localhost:5173',
  'http://localhost:3000',
]

export const CORS_HEADERS = {
  'Access-Control-Allow-Origin': ALLOWED_ORIGINS[0],
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, Last-Event-ID',
  'Vary': 'Origin',
}

// Echo the request Origin only when allowlisted; otherwise fall back to the
// primary production origin. Never reflect arbitrary origins or '*'.
export function corsHeaders(request) {
  const origin = request?.headers?.get?.('Origin') || ''
  const allow = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0]
  return { ...CORS_HEADERS, 'Access-Control-Allow-Origin': allow }
}

const TOKEN_TTL_SECONDS = 60 * 60 * 24 * 7 // 7 days

function getSecret(env) {
  const secret = env?.AUTH_SECRET
  if (!secret) {
    // Fail closed: never fall back to a hard-coded development secret.
    // Production must set AUTH_SECRET in Pages Settings > Environment variables.
    throw new Error('AUTH_SECRET is not configured')
  }
  return secret
}

function bytesToB64Url(bytes) {
  let bin = ''
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function b64UrlToBytes(str) {
  const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4))
  const bin = atob(str.replace(/-/g, '+').replace(/_/g, '/') + pad)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return bytes
}

async function hmacSign(secret, dataStr) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(dataStr))
  return bytesToB64Url(new Uint8Array(sig))
}

export async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Verify a LINE webhook request signature (HMAC-SHA256, base64).
 * Returns false when any input is missing (caller decides fail-open vs fail-closed).
 * String comparison matches the existing auth-helper strength convention.
 */
export async function verifyLineSignature(rawBody, signature, secret) {
  if (!secret || !signature || !rawBody) return false
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(rawBody))
  const bytes = new Uint8Array(sig)
  let bin = ''
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
  return btoa(bin) === signature
}

function randomSaltHex() {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Salted password hashing (dual-verify migration scheme).
 * - New hashes: { salt, hash: sha256(salt + password) }, salt stored in users.password_salt.
 * - Legacy rows have password_salt NULL and a plain sha256(password) hash.
 * String comparison matches the prior SQL-equality strength; login attempts
 * are rate-limited by Cloudflare, so no timing oracle is introduced here.
 */
export async function hashPassword(password) {
  const salt = randomSaltHex()
  const hash = await sha256Hex(salt + password)
  return { salt, hash }
}

export async function verifyPasswordHash(password, storedHash, storedSalt) {
  if (storedSalt) {
    const hash = await sha256Hex(storedSalt + password)
    return hash === storedHash
  }
  const legacy = await sha256Hex(password)
  return legacy === storedHash
}

export async function maybeRehashPassword(db, row, password) {
  if (row.password_salt) return
  try {
    const upgraded = await hashPassword(password)
    await db
      .prepare('UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?')
      .bind(upgraded.hash, upgraded.salt, row.id)
      .run()
  } catch (rehashErr) {
    console.warn('Password rehash failed:', rehashErr?.message)
  }
}

/**
 * Normalizes the token-revocation epoch. Tokens issued before this field
 * existed have no `ver`; treat them as version 0 so legacy sessions keep
 * working until the user's first password change/logout.
 */
export function normalizeTokenVersion(value) {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0
}

export function normalizeTokenIssuedAt(value) {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0
}

let lastTokenIssuedAt = 0
// Each wall-clock millisecond gets sub-millisecond slots so two isolates that
// mint a token in the same millisecond do not stamp an identical `iat`.
const TOKEN_IAT_SLOTS = 4096

function nextTokenIssuedAt(minIssuedAt = 0) {
  const base = Date.now() * TOKEN_IAT_SLOTS
  const entropy = Math.floor(Math.random() * TOKEN_IAT_SLOTS)
  const floor = Math.max(lastTokenIssuedAt, normalizeTokenIssuedAt(minIssuedAt))
  let candidate = base + entropy
  if (candidate <= floor) candidate = floor + 1
  lastTokenIssuedAt = candidate
  return candidate
}

function randomTokenId() {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID()
    }
  } catch {}
  const bytes = new Uint8Array(16)
  try {
    crypto.getRandomValues(bytes)
  } catch {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256)
  }
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('')
}

function utf8ToHex(value) {
  const bytes = new TextEncoder().encode(String(value ?? ''))
  let hex = ''
  for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, '0')
  return hex
}

function revokedTokenPrefix(uid, issuedAt) {
  return `auth_revoked:${utf8ToHex(uid)}:${tokenIssuedAtBucket(issuedAt)}:`
}

export function buildRevokedTokenKey(uid, issuedAt, jti) {
  return `${revokedTokenPrefix(uid, issuedAt)}${utf8ToHex(String(jti || '').trim())}`
}

function tokenIssuedAtBucket(value) {
  const issuedAt = normalizeTokenIssuedAt(value)
  if (!issuedAt) return 0
  const msBucket = Math.floor(issuedAt / TOKEN_IAT_SLOTS)
  // New iat values encode (epoch ms * TOKEN_IAT_SLOTS + slot). Legacy/synthetic
  // values without the slot scale are compared directly.
  return msBucket >= 1_000_000_000_000 ? msBucket : issuedAt
}

/**
 * Evaluates logout revocation for a verified token. A token older than
 * `tokens_revoked_before`'s wall-clock millisecond bucket is revoked. Tokens in
 * the same millisecond bucket are disambiguated by their unique `jti` row so
 * two isolates minting tokens in the same millisecond (even at different slots
 * or colliding slots) cannot revoke each other. Tokens without `jti` and
 * legacy cuts without any tracked jti row keep the old inclusive cutoff
 * behavior; lookup failures fail closed.
 */
export async function isTokenRevokedByEpoch(db, auth, revokedBefore) {
  const cutoff = normalizeTokenIssuedAt(revokedBefore)
  if (!(cutoff > 0)) return false
  const issuedBucket = tokenIssuedAtBucket(auth?.iat)
  const cutoffBucket = tokenIssuedAtBucket(cutoff)
  if (issuedBucket < cutoffBucket) return true
  if (issuedBucket > cutoffBucket) return false
  const jti = typeof auth?.jti === 'string' ? auth.jti.trim() : ''
  if (!jti) return true
  if (!db?.prepare || !auth?.uid) return true
  const key = buildRevokedTokenKey(auth.uid, cutoff, jti)
  try {
    const exact = await db.prepare('SELECT 1 AS found FROM appconfigs WHERE key = ? LIMIT 1').bind(key).first()
    if (exact) return true
    const marker = await db
      .prepare('SELECT 1 AS found FROM appconfigs WHERE key LIKE ? AND key <> ? LIMIT 1')
      .bind(`${revokedTokenPrefix(auth.uid, cutoff)}%`, key)
      .first()
    // If another token was recorded at this exact cutoff, this token is a
    // same-millisecond collision sibling and must stay alive. With no tracked
    // row, treat the cutoff as legacy/inclusive (revoked).
    if (marker) return false
    // Markers written before millisecond-bucket keys used the raw slot-scaled
    // iat in the key. Compare their bucket in code so same-ms siblings stay
    // alive across that format change.
    const legacyPrefix = `auth_revoked:${utf8ToHex(auth.uid)}:`
    const legacyStmt = db.prepare('SELECT key FROM appconfigs WHERE key LIKE ?')
    const legacyBound = legacyStmt?.bind?.(`${legacyPrefix}%`)
    const legacyResult = typeof legacyBound?.all === 'function' ? await legacyBound.all() : []
    const legacyRows = Array.isArray(legacyResult)
      ? legacyResult
      : (Array.isArray(legacyResult?.results) ? legacyResult.results : [])
    const jtiHex = utf8ToHex(String(jti || '').trim())
    let legacySibling = false
    for (const row of legacyRows) {
      const storedKey = typeof row === 'string' ? row : row?.key
      if (typeof storedKey !== 'string' || !storedKey.startsWith(legacyPrefix)) continue
      const rest = storedKey.slice(legacyPrefix.length)
      const sep = rest.indexOf(':')
      if (sep <= 0) continue
      const iatPart = rest.slice(0, sep)
      const jtiPart = rest.slice(sep + 1)
      if (!/^\d+$/.test(iatPart)) continue
      if (tokenIssuedAtBucket(Number(iatPart)) !== cutoffBucket) continue
      if (jtiPart === jtiHex) return true
      legacySibling = true
    }
    return !legacySibling
  } catch {
    return true
  }
}

/**
 * Reads the logout revocation epoch for a user (millisecond issued-at cutoff).
 * Tokens issued at or before this instant are revoked; logout records the
 * specific token's issued-at instead of bumping token_version globally, so a
 * late logout request cannot revoke a newer login session. Pre-migration
 * deployments without the column degrade to no logout-epoch revocation.
 */
export async function getLiveTokenRevokedBefore(db, userId) {
  if (!db?.prepare || !userId) return 0
  try {
    const stmt = db.prepare('SELECT tokens_revoked_before FROM users WHERE id = ?')
    const bound = stmt?.bind?.(userId)
    if (typeof bound?.first !== 'function') return 0
    const row = await bound.first()
    return normalizeTokenIssuedAt(row?.tokens_revoked_before)
  } catch (err) {
    if (/no such column/i.test(String(err?.message || ''))) return 0
    throw err
  }
}

/**
 * Reads the live `users.token_version` for a user. Returns 0 when the column
 * (or the user) is missing so a deployment that lands before the migration
 * degrades to "no revocation" instead of locking everyone out.
 */
export async function getLiveTokenVersion(db, userId) {
  if (!db?.prepare || !userId) return 0
  try {
    const stmt = db.prepare('SELECT token_version FROM users WHERE id = ?')
    const bound = stmt?.bind?.(userId)
    if (typeof bound?.first !== 'function') return 0
    const row = await bound.first()
    return normalizeTokenVersion(row?.token_version)
  } catch (err) {
    if (/no such column/i.test(String(err?.message || ''))) {
      return 0
    }
    throw err
  }
}

export async function createAuthToken(env, payload, options = {}) {
  const providedIat = normalizeTokenIssuedAt(payload?.iat)
  const minIssuedAt = normalizeTokenIssuedAt(options?.minIssuedAt)
  const providedJti = typeof payload?.jti === 'string' ? payload.jti.trim() : ''
  const body = {
    ...payload,
    jti: providedJti || randomTokenId(),
    iat: providedIat > 0 ? providedIat : nextTokenIssuedAt(minIssuedAt),
    exp: Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS,
  }
  const data = bytesToB64Url(new TextEncoder().encode(JSON.stringify(body)))
  const sig = await hmacSign(getSecret(env), data)
  return `${data}.${sig}`
}

export async function verifyAuthToken(env, token) {
  if (!token || typeof token !== 'string') return null
  const parts = token.split('.')
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null
  const [data, sig] = parts
  try {
    const expected = await hmacSign(getSecret(env), data)
    if (sig !== expected) return null
    const payload = JSON.parse(new TextDecoder().decode(b64UrlToBytes(data)))
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null
    return payload
  } catch {
    return null
  }
}

/**
 * Resolves live role/status from D1 `users` for a verified Bearer token.
 * Prevents demoted/deactivated users from retaining stale privileges for the 7-day token TTL
 * and lets promoted users exercise their new role immediately.
 *
 * Token revocation: tokens carry `ver` (default 0). A token whose `ver` does
 * not match the live `users.token_version` was invalidated by a password
 * change or logout and is rejected as revoked.
 *
 * @param {Object} db - D1 database binding
 * @param {{ uid?: string|number, username?: string, role?: string, ver?: number }|null} auth - Verified token payload
 * @returns {Promise<Object|null>} Live-resolved auth payload or `{ ...auth, _inactive: true }`
 */
export async function resolveLiveAuthUser(db, auth) {
  if (!auth) return null
  // Session tokens always carry a user id. Purpose-specific tokens (for
  // example the LINE OAuth `line_login_state` token) are signed by the same
  // secret but must never be accepted as an authenticated session.
  if (auth.purpose) return null
  if (!auth.uid) return auth
  if (!db?.prepare) return auth
  try {
    const stmt = db.prepare('SELECT role, status, permissions, token_version, tokens_revoked_before FROM users WHERE id = ?')
    const bound = stmt?.bind?.(auth.uid)
    if (typeof bound?.first !== 'function') return auth
    const row = await bound.first()
    if (row === undefined) return auth
    if (!row || row.status === 'inactive') return { ...auth, _inactive: true }
    const liveVersion = normalizeTokenVersion(row.token_version)
    const tokenVersion = normalizeTokenVersion(auth.ver)
    const revokedBefore = normalizeTokenIssuedAt(row.tokens_revoked_before)
    const revoked = tokenVersion !== liveVersion || await isTokenRevokedByEpoch(db, auth, revokedBefore)
    if (revoked) {
      return { ...auth, _inactive: true, _revoked: true }
    }
    let permissions = {}
    try {
      permissions = typeof row.permissions === 'string'
        ? JSON.parse(row.permissions)
        : (row.permissions || {})
    } catch {
      permissions = {}
    }
    return {
      ...auth,
      role: row.role || auth.role,
      status: row.status || 'active',
      permissions: permissions && typeof permissions === 'object' ? permissions : {},
    }
  } catch (err) {
    if (!/no such column[^]*(tokens_revoked_before|token_version)/i.test(String(err?.message || ''))) {
      return { ...auth, _inactive: true }
    }
    // First retry without the new `tokens_revoked_before` column, while still
    // enforcing `token_version` so a pre-migration deployment cannot silently
    // accept revoked tokens.
    try {
      const midStmt = db.prepare('SELECT role, status, permissions, token_version FROM users WHERE id = ?')
      const midBound = midStmt?.bind?.(auth.uid)
      const row = typeof midBound?.first === 'function' ? await midBound.first() : undefined
      if (row === undefined) return { ...auth, _inactive: true }
      if (!row || row.status === 'inactive') return { ...auth, _inactive: true }
      const liveVersion = normalizeTokenVersion(row.token_version)
      if (normalizeTokenVersion(auth.ver) !== liveVersion) {
        return { ...auth, _inactive: true, _revoked: true }
      }
      let permissions = {}
      try {
        permissions = typeof row.permissions === 'string'
          ? JSON.parse(row.permissions)
          : (row.permissions || {})
      } catch {
        permissions = {}
      }
      return {
        ...auth,
        role: row.role || auth.role,
        status: row.status || 'active',
        permissions: permissions && typeof permissions === 'object' ? permissions : {},
      }
    } catch (midErr) {
      if (!/no such column[^]*token_version/i.test(String(midErr?.message || ''))) {
        return { ...auth, _inactive: true }
      }
      // The token_version column may be missing on a pre-migration deployment.
      // Try the pre-version query so role/status are still enforced; if even
      // that fails, fail closed instead of accepting a token whose live state
      // cannot be verified.
      try {
        const fallbackStmt = db.prepare('SELECT role, status, permissions FROM users WHERE id = ?')
        const fallbackBound = fallbackStmt?.bind?.(auth.uid)
        const row = typeof fallbackBound?.first === 'function' ? await fallbackBound.first() : undefined
        if (row === undefined) return { ...auth, _inactive: true }
        if (!row || row.status === 'inactive') return { ...auth, _inactive: true }
        let permissions = {}
        try {
          permissions = typeof row.permissions === 'string'
            ? JSON.parse(row.permissions)
            : (row.permissions || {})
        } catch {
          permissions = {}
        }
        return {
          ...auth,
          role: row.role || auth.role,
          status: row.status || 'active',
          permissions: permissions && typeof permissions === 'object' ? permissions : {},
        }
      } catch {
        return { ...auth, _inactive: true }
      }
    }
  }
}

/**
 * Shared menu-permission gate for Pages Functions outside /api/d1/query.
 * Admin always passes; privileged role names never bypass a missing grant.
 */
export function hasMenuWritePermission(auth, menuKeys = []) {
  if (!auth) return false
  if (auth.role === 'admin') return true
  let permissions = auth.permissions
  if (typeof permissions === 'string') {
    try { permissions = JSON.parse(permissions) } catch { permissions = {} }
  }
  if (!permissions || typeof permissions !== 'object') return false
  const keys = Array.isArray(menuKeys) ? menuKeys : [menuKeys]
  return keys.some((menu) => {
    const actions = permissions[menu]
    return Array.isArray(actions) && (actions.includes('add') || actions.includes('edit'))
  })
}

export function hasAnyMenuWritePermission(auth) {
  if (!auth) return false
  if (auth.role === 'admin') return true
  let permissions = auth.permissions
  if (typeof permissions === 'string') {
    try { permissions = JSON.parse(permissions) } catch { permissions = {} }
  }
  if (!permissions || typeof permissions !== 'object') return false
  return Object.values(permissions).some((actions) => (
    Array.isArray(actions) && actions.some((a) => a === 'add' || a === 'edit' || a === 'delete')
  ))
}

export function getBearerToken(request) {
  if (!request) return ''
  const header = request.headers?.get?.('Authorization') || ''
  if (header.toLowerCase().startsWith('bearer ')) return header.slice(7).trim()
  // Fallback for EventSource (cannot set custom headers)
  if (!request.url) return ''
  try {
    return new URL(request.url).searchParams.get('token') || ''
  } catch {
    return ''
  }
}

export function jsonResponse(data, status = 200, request = null) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...(request ? corsHeaders(request) : CORS_HEADERS) },
  })
}
