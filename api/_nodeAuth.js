import { createHmac, timingSafeEqual } from 'node:crypto'

function hmacB64Url(secret, signingInput) {
  return createHmac('sha256', secret)
    .update(signingInput)
    .digest('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

function decodeB64UrlJson(segment) {
  const pad = segment.length % 4 === 0 ? '' : '='.repeat(4 - (segment.length % 4))
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/') + pad
  return JSON.parse(Buffer.from(normalized, 'base64').toString('utf8'))
}

export function getNodeBearerToken(req) {
  const authHeader = String(req?.headers?.authorization || req?.headers?.Authorization || '')
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim()
  }
  return ''
}

/**
 * Verifies both Cloudflare 2-part HMAC tokens (`data.sig`) and standard 3-part HS256 JWTs.
 * Returns the decoded payload on success, or null when missing/invalid/expired.
 */
export function verifyBearerPayload(token = '') {
  const secret = process.env.AUTH_SECRET
  if (!secret || !token) return null
  const parts = String(token).split('.')
  if (parts.length !== 2 && parts.length !== 3) return null

  try {
    const signingInput = parts.length === 2 ? parts[0] : `${parts[0]}.${parts[1]}`
    const payloadSegment = parts.length === 2 ? parts[0] : parts[1]
    const signatureSegment = parts.length === 2 ? parts[1] : parts[2]
    const expected = hmacB64Url(secret, signingInput)
    const a = Buffer.from(signatureSegment)
    const c = Buffer.from(expected)
    if (a.length !== c.length || !timingSafeEqual(a, c)) return null

    const payload = decodeB64UrlJson(payloadSegment)
    if (!payload.exp || Number(payload.exp) < Math.floor(Date.now() / 1000)) return null
    if (!payload.uid && !payload.role && !payload.username && !payload.sub) return null
    return payload
  } catch {
    return null
  }
}

export function verifyBearerJwt(token = '') {
  return Boolean(verifyBearerPayload(token))
}
