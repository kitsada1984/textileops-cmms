export const QR_SESSION_TTL_MS = 10 * 60 * 1000

export function qrSessionKey(code) {
  return `line_login_session_${String(code || '').trim().toUpperCase()}`
}

export function parseSessionTimestamp(raw) {
  if (typeof raw === 'number') return raw
  if (typeof raw === 'string' && raw.trim() !== '') {
    return /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : Date.parse(raw)
  }
  return NaN
}

export function isSessionTimestampExpired(raw, ttlMs, now = Date.now()) {
  const createdMs = parseSessionTimestamp(raw)
  return !Number.isFinite(createdMs) || createdMs <= 0 || now - createdMs > ttlMs
}

export function buildAuthenticatedQrSession(existingSession, { code, user, now = Date.now() }) {
  const normalizedCode = String(code ?? existingSession?.code ?? '').trim().toUpperCase()
  if (!/^[A-Z0-9]{6}$/.test(normalizedCode)) return null
  if (!existingSession || existingSession.status !== 'pending') return null
  if (isSessionTimestampExpired(existingSession.created_at, QR_SESSION_TTL_MS, now)) return null
  return {
    ...existingSession,
    code: normalizedCode,
    status: 'authenticated',
    user,
    created_at: existingSession.created_at || parseSessionTimestamp(existingSession.created_at),
    updated_at: now,
  }
}
