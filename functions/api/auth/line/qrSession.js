export const QR_SESSION_TTL_MS = 10 * 60 * 1000
export const INACTIVE_LINE_USER_MESSAGE = 'บัญชีผู้ใช้นี้ถูกระงับการใช้งาน กรุณาติดต่อผู้ดูแลระบบ'
export const DENIED_QR_MESSAGE = 'การเข้าสู่ระบบถูกยกเลิกจากอุปกรณ์มือถือ'
export const QR_CONFIRM_COOKIE = 'line_qr_confirm_state'
export const QR_CONFIRM_COOKIE_PATH = '/api/auth/line/confirm'

export function buildQrConfirmCookie(urlObj, token) {
  return `${QR_CONFIRM_COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=${QR_CONFIRM_COOKIE_PATH}; Max-Age=600${urlObj?.protocol === 'https:' ? '; Secure' : ''}`
}

export function clearQrConfirmCookie(urlObj) {
  return `${QR_CONFIRM_COOKIE}=; HttpOnly; SameSite=Lax; Path=${QR_CONFIRM_COOKIE_PATH}; Max-Age=0${urlObj?.protocol === 'https:' ? '; Secure' : ''}`
}

export function qrSessionKey(code) {
  return `line_login_session_${String(code || '').trim().toUpperCase()}`
}

export function qrBindKey(bindId) {
  return `line_login_bind_${String(bindId || '').trim()}`
}

export function generateOpaqueToken(byteLength = 24) {
  const len = Math.max(16, Math.min(48, Number(byteLength) || 24))
  if (typeof crypto === 'undefined' || typeof crypto.getRandomValues !== 'function') {
    throw new Error('Secure random generator unavailable')
  }
  const bytes = new Uint8Array(len)
  crypto.getRandomValues(bytes)
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('')
}

export function normalizeQrSessionCode(value) {
  const normalized = String(value ?? '').trim().toUpperCase()
  return /^[A-Z0-9]{6}$/.test(normalized) ? normalized : null
}

export function readCookieValue(request, name) {
  const header = request?.headers?.get?.('cookie') || ''
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq < 0) continue
    if (part.slice(0, eq).trim() !== name) continue
    const raw = part.slice(eq + 1).trim()
    try {
      return decodeURIComponent(raw)
    } catch {
      return raw
    }
  }
  return ''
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

export function secureTokenEquals(a, b) {
  const left = String(a ?? '')
  const right = String(b ?? '')
  if (!left || !right || left.length !== right.length) return false
  let diff = 0
  for (let i = 0; i < left.length; i++) diff |= left.charCodeAt(i) ^ right.charCodeAt(i)
  return diff === 0
}

function matchesSessionCode(existingSession, code) {
  const normalizedCode = normalizeQrSessionCode(code ?? existingSession?.code)
  if (!normalizedCode) return null
  const storedCode = normalizeQrSessionCode(existingSession?.code)
  if (storedCode && storedCode !== normalizedCode) return null
  return normalizedCode
}

function omitSessionKeys(session, keys) {
  const out = {}
  for (const [key, value] of Object.entries(session || {})) {
    if (!keys.includes(key)) out[key] = value
  }
  return out
}

function resolvePendingSessionCode(existingSession, code, now) {
  const normalizedCode = matchesSessionCode(existingSession, code)
  if (!normalizedCode) return null
  if (!existingSession || existingSession.status !== 'pending') return null
  if (isSessionTimestampExpired(existingSession.created_at, QR_SESSION_TTL_MS, now)) return null
  return normalizedCode
}

export function buildAuthenticatedQrSession(existingSession, { code, user, now = Date.now() }) {
  const normalizedCode = resolvePendingSessionCode(existingSession, code, now)
  if (!normalizedCode) return null
  return {
    ...existingSession,
    code: normalizedCode,
    status: 'authenticated',
    user,
    created_at: existingSession.created_at || parseSessionTimestamp(existingSession.created_at),
    updated_at: now,
  }
}

export function buildAwaitingConfirmQrSession(
  existingSession,
  { code, confirmId, user, now = Date.now() }
) {
  const normalizedCode = resolvePendingSessionCode(existingSession, code, now)
  if (!normalizedCode || !confirmId || !user) return null
  const rest = omitSessionKeys(existingSession, ['confirm_id'])
  return {
    ...rest,
    code: normalizedCode,
    status: 'awaiting_confirm',
    confirm_id: String(confirmId),
    user,
    created_at: existingSession.created_at,
    updated_at: now,
  }
}

export function isQrSessionAwaitingConfirm(
  session,
  { code, confirmId, now = Date.now() } = {}
) {
  if (!session || typeof session !== 'object') return false
  if (!matchesSessionCode(session, code)) return false
  if (session.status !== 'awaiting_confirm') return false
  if (!secureTokenEquals(session.confirm_id, confirmId)) return false
  if (!session.user) return false
  if (isSessionTimestampExpired(session.created_at, QR_SESSION_TTL_MS, now)) return false
  return true
}

export function buildConfirmedQrSession(
  existingSession,
  { code, confirmId, now = Date.now() }
) {
  if (!isQrSessionAwaitingConfirm(existingSession, { code, confirmId, now })) return null
  const normalizedCode = matchesSessionCode(existingSession, code)
  const rest = omitSessionKeys(existingSession, ['confirm_id'])
  return {
    ...rest,
    code: normalizedCode,
    status: 'authenticated',
    user: existingSession.user,
    created_at: existingSession.created_at,
    confirmed_at: now,
    updated_at: now,
  }
}

export function buildDeniedQrSession(
  existingSession,
  { code, confirmId, error = DENIED_QR_MESSAGE, now = Date.now() }
) {
  if (!isQrSessionAwaitingConfirm(existingSession, { code, confirmId, now })) return null
  const normalizedCode = matchesSessionCode(existingSession, code)
  const rest = omitSessionKeys(existingSession, ['confirm_id', 'user'])
  return {
    ...rest,
    code: normalizedCode,
    status: 'denied',
    error: error || DENIED_QR_MESSAGE,
    created_at: existingSession.created_at,
    updated_at: now,
  }
}

export function buildInactiveQrSession(existingSession, { code, error = INACTIVE_LINE_USER_MESSAGE, now = Date.now() }) {
  const normalizedCode = resolvePendingSessionCode(existingSession, code, now)
  if (!normalizedCode) return null
  return {
    ...existingSession,
    code: normalizedCode,
    status: 'inactive',
    error: error || INACTIVE_LINE_USER_MESSAGE,
    updated_at: now,
  }
}
