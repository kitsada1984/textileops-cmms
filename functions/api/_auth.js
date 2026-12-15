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

export async function createAuthToken(env, payload) {
  const body = { ...payload, exp: Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS }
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
    const stmt = db.prepare('SELECT role, status, permissions, token_version FROM users WHERE id = ?')
    const bound = stmt?.bind?.(auth.uid)
    if (typeof bound?.first !== 'function') return auth
    const row = await bound.first()
    if (row === undefined) return auth
    if (!row || row.status === 'inactive') return { ...auth, _inactive: true }
    const liveVersion = normalizeTokenVersion(row.token_version)
    const tokenVersion = normalizeTokenVersion(auth.ver)
    if (tokenVersion !== liveVersion) {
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
  } catch {
    // The token_version column may be missing on a pre-migration deployment,
    // or the DB may be temporarily unavailable. Try the pre-version query so
    // role/status are still enforced; if even that fails, fail closed instead
    // of accepting a token whose live state cannot be verified.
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
