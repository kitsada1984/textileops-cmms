// src/utils/loopGuard.js
// Client-side Loop Detector & Circuit Breaker for Cloudflare D1 & R2 calls.
// Prevents accidental runaway useEffect / retry loops from exhausting quota.

const STORAGE_KEY = 'textileops_loop_guard_events'
const AUTH_TOKEN_KEY = 'textileops_auth_token'
const MAX_EVENTS = 30

export const LOOP_GUARD_CONFIG = {
  windowMs: 10_000,
  readLimit: 20,
  writeLimit: 10,
  uploadLimit: 25,
  cooldownMs: 45_000,
  alertCooldownMs: 5 * 60_000,
}

const hitsByKey = new Map()      // key -> number[] timestamps
const breakersByKey = new Map()  // key -> { key, mode, count, limit, openedAt, expiresAt, blockedCount, path, stackHint }
const lastAlertByKey = new Map() // key -> timestamp
const listeners = new Set()

function isTestEnv() {
  return Boolean(
    import.meta.env?.TEST ||
    (typeof process !== 'undefined' && process.env?.VITEST)
  )
}

function isDisabled() {
  if (typeof window !== 'undefined' && window.__DISABLE_LOOP_GUARD__ === true) {
    return true
  }
  return false
}

function getLimitForMode(mode) {
  if (mode === 'upload') return LOOP_GUARD_CONFIG.uploadLimit
  if (mode === 'write') return LOOP_GUARD_CONFIG.writeLimit
  return LOOP_GUARD_CONFIG.readLimit
}

function captureStackHint() {
  try {
    const raw = String(new Error().stack || '')
    const lines = raw
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !l.includes('loopGuard.js') && (l.includes('/src/') || l.includes('src/')))
    return lines.slice(0, 3).join(' | ').slice(0, 300)
  } catch {
    return ''
  }
}

function getCurrentPath() {
  try {
    return typeof window !== 'undefined' && window.location ? window.location.pathname : ''
  } catch {
    return ''
  }
}

function loadEvents() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function saveEvents(events) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(events.slice(0, MAX_EVENTS)))
  } catch {}
}

function recordEvent(entry) {
  const events = loadEvents()
  events.unshift(entry)
  saveEvents(events)
}

function emitChange() {
  const snapshot = getLoopGuardState()
  for (const listener of listeners) {
    try {
      listener(snapshot)
    } catch {}
  }
}

function sendTelegramLoopAlert({ key, mode, count, limit, path, stackHint }) {
  const now = Date.now()
  const lastAlert = lastAlertByKey.get(key) || 0
  if (now - lastAlert < LOOP_GUARD_CONFIG.alertCooldownMs) return
  lastAlertByKey.set(key, now)

  if (typeof fetch !== 'function') return
  let token = ''
  try {
    token = localStorage.getItem(AUTH_TOKEN_KEY) || ''
  } catch {}

  try {
    // Call /api/telegram-notify directly so alerting never re-enters d1Client/appconfigs.
    Promise.resolve(
      fetch('/api/telegram-notify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          kind: 'crash',
          text: '',
          details: {
            message: `[LoopGuard] ตรวจพบลูป ${key} (${count}/${limit} ครั้งใน 10 วิ, mode=${mode})`,
            path: path || 'unknown',
            stack: stackHint || '',
          },
        }),
      })
    ).catch(() => {})
  } catch {}
}

export function getLoopGuardState() {
  const now = Date.now()
  for (const [key, breaker] of breakersByKey.entries()) {
    if (breaker.expiresAt <= now) {
      breakersByKey.delete(key)
    }
  }
  return {
    activeBreakers: [...breakersByKey.values()],
    events: loadEvents(),
  }
}

export function subscribeLoopGuard(listener) {
  if (typeof listener !== 'function') return () => {}
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function resetLoopGuard(key) {
  if (key) {
    hitsByKey.delete(key)
    breakersByKey.delete(key)
    lastAlertByKey.delete(key)
  } else {
    hitsByKey.clear()
    breakersByKey.clear()
    lastAlertByKey.clear()
  }
  emitChange()
}

export function clearLoopGuardHistory() {
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {}
  emitChange()
}

export function checkLoopGuard(key, mode = 'read', options = {}) {
  if (!key || isDisabled()) return { allowed: true }
  if (isTestEnv() && !options.enableInTests) return { allowed: true }

  const now = Date.now()
  const existing = breakersByKey.get(key)
  if (existing) {
    if (existing.expiresAt > now) {
      existing.blockedCount += 1
      emitChange()
      return {
        allowed: false,
        code: 'LOOP_DETECTED',
        retryAfterMs: existing.expiresAt - now,
        message: `ระบบหยุดคำขอชั่วคราวเนื่องจากพบการเรียก "${key}" ซ้ำผิดปกติ (รอ ${Math.ceil((existing.expiresAt - now) / 1000)} วิ)`,
      }
    }
    breakersByKey.delete(key)
    hitsByKey.delete(key)
  }

  const windowStart = now - LOOP_GUARD_CONFIG.windowMs
  const prevHits = (hitsByKey.get(key) || []).filter((ts) => ts >= windowStart)
  prevHits.push(now)
  hitsByKey.set(key, prevHits)

  const limit = getLimitForMode(mode)
  if (prevHits.length > limit) {
    const path = getCurrentPath()
    const stackHint = captureStackHint()
    const breaker = {
      key,
      mode,
      count: prevHits.length,
      limit,
      openedAt: now,
      expiresAt: now + LOOP_GUARD_CONFIG.cooldownMs,
      blockedCount: 1,
      path,
      stackHint,
    }
    breakersByKey.set(key, breaker)
    recordEvent({
      key,
      mode,
      count: prevHits.length,
      limit,
      path,
      stackHint,
      timestamp: new Date(now).toISOString(),
    })
    console.warn(`[LoopGuard] Circuit breaker OPEN for "${key}" (${prevHits.length}/${limit} in 10s)`, { path, stackHint })
    sendTelegramLoopAlert(breaker)
    emitChange()
    return {
      allowed: false,
      code: 'LOOP_DETECTED',
      retryAfterMs: LOOP_GUARD_CONFIG.cooldownMs,
      message: `ระบบหยุดคำขอชั่วคราวเนื่องจากพบการเรียก "${key}" ซ้ำผิดปกติ (${prevHits.length}/${limit} ครั้งใน 10 วิ)`,
    }
  }

  return { allowed: true }
}
