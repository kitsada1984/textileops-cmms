import { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react'
import { supabase } from '../supabase'
import { d1, getAuthToken, setAuthToken } from '../api/d1Client'
import { getActiveDbProvider } from '../api/dbClient'
import { useRealtimeTables } from '../api/realtimeSync'
import { isMissingRowErrorStrict } from '../utils/inventory'
import { clearGeminiConfigCache } from '../utils/geminiVision'

const AuthContext = createContext(null)
const lineExchangeRequests = new Map()

function exchangeLineCode(payload) {
  const key = typeof payload === 'string'
    ? `code:${payload}`
    : (payload?.magic_token ? `magic:${payload.magic_token}` : `code:${payload?.code || ''}`)
  const body = typeof payload === 'string' ? { code: payload } : payload
  if (lineExchangeRequests.has(key)) return lineExchangeRequests.get(key)
  const request = (async () => {
    try {
      const res = await fetch('/api/auth/line/exchange', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const result = await res.json().catch(() => ({}))
      if (res.ok && result.ok && result.token && result.user) {
        return { token: result.token, user: result.user }
      }
      return { error: result.error || 'ไม่สามารถยืนยันการเข้าสู่ระบบด้วย LINE ได้ กรุณาลองใหม่อีกครั้ง' }
    } catch {
      return { error: 'เชื่อมต่อเซิร์ฟเวอร์เพื่อยืนยันการเข้าสู่ระบบไม่สำเร็จ กรุณาลองใหม่อีกครั้ง' }
    }
  })()
  lineExchangeRequests.set(key, request)
  request.then(
    () => { if (lineExchangeRequests.get(key) === request) lineExchangeRequests.delete(key) },
    () => { if (lineExchangeRequests.get(key) === request) lineExchangeRequests.delete(key) }
  )
  return request
}

export async function hashPassword(password) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(password))
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('')
}

export async function hashSaltedPassword(password) {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  const salt = Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('')
  const hash = await hashPassword(salt + password)
  return { salt, hash }
}

// permissions = { menuKey: ["view","add","edit","delete"] }
export const PERM_ACTIONS = ['view', 'add', 'edit', 'delete']

// D1 เก็บ permissions เป็น TEXT (JSON string) — parse ให้เป็น object ทุกครั้งที่อ่านจาก DB
export function parsePermissions(p) {
  if (typeof p === 'string') {
    try { p = JSON.parse(p) } catch { p = {} }
  }
  return p && typeof p === 'object' ? p : {}
}

// คืน user ที่ permissions เป็น object พร้อมใช้เสมอ
export function normalizeUser(u) {
  if (!u) return u
  return { ...u, permissions: parsePermissions(u.permissions) }
}

export function canAccess(user, menuKey) {
  if (!user) return false
  if (user.role === 'admin') return true
  if (Array.isArray(menuKey)) {
    return menuKey.some((k) => canAccess(user, k))
  }
  const perms = parsePermissions(user.permissions)?.[menuKey]
  return Array.isArray(perms) && perms.length > 0
}

export function hasPerm(user, menuKey, action = 'view') {
  if (!user) return false
  if (user.role === 'admin') return true
  if (Array.isArray(menuKey)) {
    return menuKey.some((k) => hasPerm(user, k, action))
  }
  const perms = parsePermissions(user.permissions)?.[menuKey]
  return Array.isArray(perms) && perms.includes(action)
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(undefined)
  const sessionEpochRef = useRef(0)
  const pendingLogoutRef = useRef(null)

  const logout = useCallback(() => {
    sessionEpochRef.current += 1
    // Capture the token before clearing local state and ask the server to bump
    // token_version. Fire-and-forget: logout must work offline / with an
    // expired token, so failures never block the local cleanup below.
    const token = getAuthToken()
    if (token && getActiveDbProvider() === 'd1') {
      try {
        pendingLogoutRef.current = fetch('/api/d1/auth/logout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        }).catch(() => {})
      } catch {}
    }
    localStorage.removeItem('app_user')
    localStorage.removeItem('line_settings')
    localStorage.removeItem('telegram_settings')
    try {
      const keysToRemove = []
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i)
        if (key && (key.startsWith('textileops_tbl_') || key.startsWith('txops_tbl_'))) keysToRemove.push(key)
      }
      keysToRemove.forEach((key) => localStorage.removeItem(key))
      sessionStorage.removeItem('line_settings_baseline_v1')
      sessionStorage.removeItem('telegram_settings_baseline_v1')
    } catch {}
    clearGeminiConfigCache()
    setAuthToken('')
    setUser(null)
  }, [])

  const refreshUser = useCallback(async () => {
    const stored = localStorage.getItem('app_user')
    if (!stored) return
    let storedId = ''
    try {
      storedId = JSON.parse(stored)?.id || ''
    } catch {
      logout()
      return
    }
    const startEpoch = sessionEpochRef.current

    if (getActiveDbProvider() === 'd1') {
      try {
        const token = localStorage.getItem('textileops_auth_token') || ''
        if (!token) {
          logout()
          return
        }
        const res = await fetch('/api/d1/auth/me', {
          headers: { Authorization: `Bearer ${token}` },
        })
        if (sessionEpochRef.current !== startEpoch || !localStorage.getItem('app_user')) return
        if (res.status === 401) {
          logout()
          return
        }
        if (res.ok) {
          const result = await res.json()
          if (sessionEpochRef.current !== startEpoch || !localStorage.getItem('app_user')) return
          if (result.ok && result.user) {
            if (result.token) {
              try { localStorage.setItem('textileops_auth_token', result.token) } catch {}
            }
            const info = normalizeUser(result.user)
            localStorage.setItem('app_user', JSON.stringify(info))
            setUser(info)
            return
          }
        }
      } catch {}
      return
    }

    if (!storedId) return
    const { data, error } = await supabase
      .from('users')
      .select('id, username, full_name, role, status, permissions')
      .eq('id', storedId)
      .single()
    if (sessionEpochRef.current !== startEpoch || !localStorage.getItem('app_user')) return
    if (isMissingRowErrorStrict(error)) {
      logout()
      return
    }
    if (data) {
      if (data.status === 'inactive') {
        logout()
        return
      }
      const info = normalizeUser({
        id: data.id,
        username: data.username,
        full_name: data.full_name || data.username,
        role: data.role,
        permissions: data.permissions,
      })
      localStorage.setItem('app_user', JSON.stringify(info))
      setUser(info)
    }
  }, [logout])

  useEffect(() => {
    let cancelled = false

    const cleanLineParams = (lineError = '') => {
      if (typeof window === 'undefined' || !window.location.search) return
      const params = new URLSearchParams(window.location.search)
      params.delete('line_token')
      params.delete('line_user')
      params.delete('line_code')
      params.delete('line_magic')
      params.delete('line_auth')
      params.delete('openExternalBrowser')
      if (lineError) params.set('line_error', lineError)
      try { sessionStorage.removeItem('textileops_return_to') } catch {}
      const cleanQuery = params.toString()
      const newUrl = window.location.pathname + (cleanQuery ? `?${cleanQuery}` : '') + window.location.hash
      window.history.replaceState({}, document.title, newUrl)
    }

    const initSession = async () => {
      const startEpoch = sessionEpochRef.current
      try {
        // LINE returns a token in the URL. Verify it against the server before
        // trusting any identity; never hydrate the user from line_user.
        if (typeof window !== 'undefined' && window.location.search) {
          const urlParams = new URLSearchParams(window.location.search)
          const lineCode = urlParams.get('line_code')
          const lineMagic = urlParams.get('line_magic')
          const lineToken = urlParams.get('line_token')
          const hasLineParams = Boolean(lineCode) || Boolean(lineMagic) || Boolean(lineToken) || urlParams.has('line_user') || urlParams.has('line_auth')

          if (hasLineParams) {
            let verifiedUser = null
            let verifiedToken = ''
            let exchangeError = ''
            if (lineCode) {
              const exchanged = await exchangeLineCode(lineCode)
              if (exchanged?.token && exchanged?.user) {
                verifiedUser = exchanged.user
                verifiedToken = exchanged.token
              } else if (exchanged?.error) {
                exchangeError = exchanged.error
              }
            }
            if (!verifiedUser && lineMagic) {
              const exchanged = await exchangeLineCode({ magic_token: lineMagic })
              if (exchanged?.token && exchanged?.user) {
                verifiedUser = exchanged.user
                verifiedToken = exchanged.token
              } else if (exchanged?.error) {
                exchangeError = exchanged.error
              }
            }
            if (!verifiedUser && lineToken) {
              try {
                const res = await fetch('/api/d1/auth/me', {
                  headers: { Authorization: `Bearer ${lineToken}` },
                })
                const result = await res.json().catch(() => ({}))
                if (res.ok && result.ok && result.user) {
                  verifiedUser = result.user
                  verifiedToken = lineToken
                }
              } catch {}
            }

            if (cancelled || sessionEpochRef.current !== startEpoch) return

            if (verifiedUser && verifiedToken) {
              sessionEpochRef.current += 1
              const normUser = normalizeUser(verifiedUser)
              setAuthToken(verifiedToken)
              localStorage.setItem('app_user', JSON.stringify(normUser))
              setUser(normUser)
              cleanLineParams()
              return
            }

            // Invalid/expired code/token or an unsigned line_user payload: discard it.
            cleanLineParams(exchangeError)
          }
        }

        if (cancelled || sessionEpochRef.current !== startEpoch) return

        const stored = localStorage.getItem('app_user')
        // Stale session from the pre-D1 version: has user profile but no auth
        // token — every API call would silently 401 and show empty pages.
        if (stored && getActiveDbProvider() === 'd1' && !localStorage.getItem('textileops_auth_token')) {
          localStorage.removeItem('app_user')
          setUser(null)
          return
        }
        if (stored) {
          setUser(normalizeUser(JSON.parse(stored)))
          // Sync latest permissions and active status from server in background
          refreshUser()
        } else {
          setUser(null)
        }
      } catch {
        if (!cancelled) setUser(null)
      }
    }

    initSession()
    return () => { cancelled = true }
  }, [refreshUser])

  // Sync latest permissions in real-time or when re-focusing
  useRealtimeTables(user ? ['users'] : [], () => {
    refreshUser()
  })

  useEffect(() => {
    let lastRefresh = Date.now()
    const handleFocus = () => {
      // Throttle to at most once per 10 seconds
      if (Date.now() - lastRefresh > 10000) {
        lastRefresh = Date.now()
        refreshUser()
      }
    }
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') handleFocus()
    }
    window.addEventListener('focus', handleFocus)
    document.addEventListener('visibilitychange', handleVisibility)
    return () => {
      window.removeEventListener('focus', handleFocus)
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [refreshUser])

  const loginWithToken = useCallback((token, userData) => {
    sessionEpochRef.current += 1
    clearGeminiConfigCache()
    setAuthToken(token)
    const norm = normalizeUser(userData)
    localStorage.setItem('app_user', JSON.stringify(norm))
    setUser(norm)
    return norm
  }, [])

  const login = useCallback(async (username, password) => {
    // A logout request may still be in flight; let it bump token_version before
    // minting the new session token, otherwise the new token is born revoked.
    if (pendingLogoutRef.current) {
      await pendingLogoutRef.current.catch(() => {})
      pendingLogoutRef.current = null
    }
    sessionEpochRef.current += 1
    if (getActiveDbProvider() === 'd1') {
      // D1-native auth via Pages Function
      const res = await fetch('/api/d1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      })
      const result = await res.json().catch(() => ({}))
      if (!res.ok || !result.ok) {
        throw new Error(result.error || 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง')
      }
      setAuthToken(result.token)
      clearGeminiConfigCache()
      localStorage.setItem('app_user', JSON.stringify(normalizeUser(result.user)))
      setUser(normalizeUser(result.user))
      return result.user
    }

    // Supabase fallback path — verified server-side so password hashes are
    // never compared in (or returned to) the browser.
    const res = await fetch('/api/supabase/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    })
    const result = await res.json().catch(() => ({}))
    if (!res.ok || !result.ok) throw new Error(result.error || 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง')
    if (result.user.status === 'inactive') throw new Error('บัญชีนี้ถูกปิดใช้งาน')

    const info = normalizeUser({
      id: result.user.id,
      username: result.user.username,
      full_name: result.user.full_name || result.user.username,
      role: result.user.role,
      permissions: result.user.permissions,
    })
    clearGeminiConfigCache()
    localStorage.setItem('app_user', JSON.stringify(info))
    setUser(info)
    return info
  }, [])

  return (
    <AuthContext.Provider value={{ user, login, logout, refreshUser, loginWithToken }}>
      {children}
    </AuthContext.Provider>
  )
}

export const useAuth = () => useContext(AuthContext)
