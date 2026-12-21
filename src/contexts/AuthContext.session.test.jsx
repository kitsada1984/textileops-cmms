import { StrictMode } from 'react'
import { render, screen, act, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { AuthProvider, useAuth } from './AuthContext'
import { getGeminiConfig, isGeminiConfigured, GEMINI_LOCAL_CACHE_KEY } from '../utils/geminiVision'

vi.mock('../api/dbClient', () => ({
  db: { from: vi.fn() },
  getActiveDbProvider: () => 'd1',
  setAuthToken: vi.fn((tok) => {
    if (tok) localStorage.setItem('textileops_auth_token', tok)
    else localStorage.removeItem('textileops_auth_token')
  }),
  getAuthToken: () => localStorage.getItem('textileops_auth_token') || '',
}))

vi.mock('../api/realtimeSync', () => ({
  useRealtimeTables: () => {},
}))

function AuthHarness({ onReady }) {
  const ctx = useAuth()
  onReady(ctx)
  return <div data-testid="auth-state">{ctx.user ? ctx.user.username : 'logged-out'}</div>
}

describe('AuthContext session integrity (logout cleanup & refresh race)', () => {
  const realFetch = globalThis.fetch

  beforeEach(() => {
    localStorage.clear()
    window.history.replaceState({}, '', '/')
  })

  afterEach(() => {
    globalThis.fetch = realFetch
    vi.restoreAllMocks()
  })

  it('clears cached line_settings & telegram_settings on logout and ignores stale in-flight refreshUser', async () => {
    localStorage.setItem('app_user', JSON.stringify({ id: 'u1', username: 'admin1', role: 'admin' }))
    localStorage.setItem('textileops_auth_token', 'tok-123')
    localStorage.setItem('line_settings', JSON.stringify({ channel_access_token: 'secret-line' }))
    localStorage.setItem('telegram_settings', JSON.stringify({ bot_token: 'secret-tg' }))

    let resolveMe
    const mePromise = new Promise((resolve) => {
      resolveMe = resolve
    })
    globalThis.fetch = vi.fn().mockImplementation(async (url) => {
      if (String(url).includes('/api/d1/auth/me')) {
        return await mePromise
      }
      return { ok: true, json: async () => ({}) }
    })

    let latestCtx
    render(
      <AuthProvider>
        <AuthHarness onReady={(ctx) => { latestCtx = ctx }} />
      </AuthProvider>
    )

    await waitFor(() => {
      expect(screen.getByTestId('auth-state')).toHaveTextContent('admin1')
    })

    // User logs out while initial /me request is still in-flight
    act(() => {
      latestCtx.logout()
    })

    expect(screen.getByTestId('auth-state')).toHaveTextContent('logged-out')
    expect(localStorage.getItem('line_settings')).toBeNull()
    expect(localStorage.getItem('telegram_settings')).toBeNull()

    // Now the stale /me response resolves — must NOT resurrect app_user!
    await act(async () => {
      resolveMe({
        ok: true,
        status: 200,
        json: async () => ({ ok: true, user: { id: 'u1', username: 'admin1', role: 'admin' } }),
      })
      await Promise.resolve()
    })

    expect(screen.getByTestId('auth-state')).toHaveTextContent('logged-out')
    expect(localStorage.getItem('app_user')).toBeNull()
  })

  it('calls the logout revocation endpoint with the captured token before clearing local state', async () => {
    localStorage.setItem('app_user', JSON.stringify({ id: 'u1', username: 'admin1', role: 'admin' }))
    localStorage.setItem('textileops_auth_token', 'tok-revoke')

    const fetchMock = vi.fn(async (url) => {
      if (String(url).includes('/api/d1/auth/me')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true, user: { id: 'u1', username: 'admin1', role: 'admin' } }),
        }
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) }
    })
    globalThis.fetch = fetchMock

    let latestCtx
    render(
      <AuthProvider>
        <AuthHarness onReady={(ctx) => { latestCtx = ctx }} />
      </AuthProvider>
    )

    await waitFor(() => {
      expect(screen.getByTestId('auth-state')).toHaveTextContent('admin1')
    })

    act(() => {
      latestCtx.logout()
    })

    const logoutCall = fetchMock.mock.calls.find(([url]) => String(url) === '/api/d1/auth/logout')
    expect(logoutCall).toBeTruthy()
    expect(logoutCall[1].method).toBe('POST')
    expect(logoutCall[1].headers.Authorization).toBe('Bearer tok-revoke')
    expect(localStorage.getItem('textileops_auth_token')).toBeNull()
  })

  it('waits for an in-flight logout before minting a new login token', async () => {
    localStorage.setItem('app_user', JSON.stringify({ id: 'u1', username: 'admin1', role: 'admin' }))
    localStorage.setItem('textileops_auth_token', 'tok-old')

    let resolveLogout
    const logoutPromise = new Promise((resolve) => { resolveLogout = resolve })
    const fetchMock = vi.fn((url) => {
      if (String(url) === '/api/d1/auth/logout') return logoutPromise
      if (String(url) === '/api/d1/auth/me') {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ ok: true, user: { id: 'u1', username: 'admin1', role: 'admin' } }),
        })
      }
      if (String(url) === '/api/d1/auth/login') {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ ok: true, token: 'tok-new', user: { id: 'u1', username: 'admin1', role: 'admin' } }),
        })
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({ ok: true }) })
    })
    globalThis.fetch = fetchMock

    let latestCtx
    render(
      <AuthProvider>
        <AuthHarness onReady={(ctx) => { latestCtx = ctx }} />
      </AuthProvider>
    )

    await waitFor(() => expect(screen.getByTestId('auth-state')).toHaveTextContent('admin1'))

    act(() => { latestCtx.logout() })
    const loginPromise = latestCtx.login('admin1', 'pass')
    await Promise.resolve()

    expect(fetchMock.mock.calls.some(([url]) => String(url) === '/api/d1/auth/login')).toBe(false)

    resolveLogout({ ok: true, status: 200, json: async () => ({ ok: true }) })
    await act(async () => { await loginPromise })

    expect(fetchMock.mock.calls.some(([url]) => String(url) === '/api/d1/auth/login')).toBe(true)
  })

  it('never trusts line_user from the URL when the token is invalid', async () => {
    window.history.replaceState({}, '', '/?line_token=forged&line_user=' + encodeURIComponent(JSON.stringify({ id: 'ghost', username: 'ghost', role: 'admin' })))
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({ ok: false, error: 'Invalid or expired token' }),
    })

    render(
      <AuthProvider>
        <AuthHarness onReady={() => {}} />
      </AuthProvider>
    )

    await waitFor(() => {
      expect(screen.getByTestId('auth-state')).toHaveTextContent('logged-out')
    })
    expect(localStorage.getItem('app_user')).toBeNull()
  })

  it('hydrates the LINE user from /auth/me, not from the URL payload', async () => {
    window.history.replaceState({}, '', '/?line_token=valid-token&line_user=' + encodeURIComponent(JSON.stringify({ id: 'ghost', username: 'ghost', role: 'admin' })))
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, user: { id: 'u1', username: 'lineuser', role: 'technician', permissions: {} } }),
    })

    render(
      <AuthProvider>
        <AuthHarness onReady={() => {}} />
      </AuthProvider>
    )

    await waitFor(() => {
      expect(screen.getByTestId('auth-state')).toHaveTextContent('lineuser')
    })
    const stored = JSON.parse(localStorage.getItem('app_user'))
    expect(stored.role).toBe('technician')
    expect(stored.username).toBe('lineuser')
  })

  it('B-8: exchanges a one-time line_code only once under StrictMode remount', async () => {
    window.history.replaceState({}, '', '/?line_auth=success&line_code=ONETIME123')
    let exchangeCalls = 0
    const fetchMock = vi.fn(async (url) => {
      if (String(url) === '/api/auth/line/exchange') {
        exchangeCalls += 1
        if (exchangeCalls > 1) {
          return { ok: false, status: 401, json: async () => ({ ok: false, error: 'expired' }) }
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            token: 'strict-token',
            user: { id: 'u1', username: 'lineuser', role: 'technician', permissions: {} },
          }),
        }
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) }
    })
    globalThis.fetch = fetchMock

    render(
      <StrictMode>
        <AuthProvider>
          <AuthHarness onReady={() => {}} />
        </AuthProvider>
      </StrictMode>
    )

    await waitFor(() => {
      expect(screen.getByTestId('auth-state')).toHaveTextContent('lineuser')
    })
    expect(exchangeCalls).toBe(1)
  })

  it('A-2: clears the cached Gemini API key from localStorage and memory on logout', async () => {
    localStorage.setItem('app_user', JSON.stringify({ id: 'u1', username: 'admin1', role: 'admin' }))
    localStorage.setItem('textileops_auth_token', 'tok-gemini')
    localStorage.setItem(GEMINI_LOCAL_CACHE_KEY, JSON.stringify({ apiKey: 'secret-gemini-key', isEnabled: true }))
    await getGeminiConfig()
    expect(isGeminiConfigured()).toBe(true)

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, user: { id: 'u1', username: 'admin1', role: 'admin' }, token: 'tok-gemini' }),
    })

    let latestCtx
    render(
      <AuthProvider>
        <AuthHarness onReady={(ctx) => { latestCtx = ctx }} />
      </AuthProvider>
    )

    await waitFor(() => expect(screen.getByTestId('auth-state')).toHaveTextContent('admin1'))
    act(() => { latestCtx.logout() })

    expect(localStorage.getItem(GEMINI_LOCAL_CACHE_KEY)).toBeNull()
    expect(isGeminiConfigured()).toBe(false)
  })

  it('A-12: a LINE login verification that finishes after logout does not resurrect the session', async () => {
    window.history.replaceState({}, '', '/?line_token=valid-line-token')
    let resolveMe
    const mePromise = new Promise((resolve) => { resolveMe = resolve })
    globalThis.fetch = vi.fn(async (url) => {
      if (String(url).includes('/api/d1/auth/me')) return await mePromise
      return { ok: true, status: 200, json: async () => ({ ok: true }) }
    })

    let latestCtx
    render(
      <AuthProvider>
        <AuthHarness onReady={(ctx) => { latestCtx = ctx }} />
      </AuthProvider>
    )
    await waitFor(() => expect(latestCtx).toBeTruthy())

    act(() => { latestCtx.logout() })

    await act(async () => {
      resolveMe({
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          user: { id: 'u1', username: 'lineuser', role: 'technician', permissions: {} },
        }),
      })
      await Promise.resolve()
    })

    expect(screen.getByTestId('auth-state')).toHaveTextContent('logged-out')
    expect(localStorage.getItem('app_user')).toBeNull()
    expect(localStorage.getItem('textileops_auth_token')).toBeNull()
  })

  it('exchanges a one-time line_code via POST and cleans it from the URL (A-07)', async () => {
    window.history.replaceState({}, '', '/?line_auth=success&line_code=ONETIME123')
    const fetchMock = vi.fn(async (url) => {
      if (String(url) === '/api/auth/line/exchange') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            token: 'fresh-token',
            user: { id: 'u1', username: 'lineuser', role: 'technician', permissions: {} },
          }),
        }
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) }
    })
    globalThis.fetch = fetchMock

    render(
      <AuthProvider>
        <AuthHarness onReady={() => {}} />
      </AuthProvider>
    )

    await waitFor(() => {
      expect(screen.getByTestId('auth-state')).toHaveTextContent('lineuser')
    })
    const exchangeCall = fetchMock.mock.calls.find(([url]) => String(url) === '/api/auth/line/exchange')
    expect(exchangeCall).toBeTruthy()
    expect(exchangeCall[1].method).toBe('POST')
    expect(JSON.parse(exchangeCall[1].body)).toEqual({ code: 'ONETIME123' })
    expect(localStorage.getItem('textileops_auth_token')).toBe('fresh-token')
    expect(window.location.search).not.toContain('line_code')
  })

  it('surfaces exchange failure via line_error instead of silently bouncing back to login', async () => {
    window.history.replaceState({}, '', '/?line_auth=success&line_code=EXPIRED123')
    globalThis.fetch = vi.fn(async (url) => {
      if (String(url) === '/api/auth/line/exchange') {
        return {
          ok: false,
          status: 401,
          json: async () => ({
            ok: false,
            error: 'ลิงก์เข้าสู่ระบบหมดอายุ กรุณาเข้าสู่ระบบใหม่อีกครั้ง',
          }),
        }
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) }
    })

    render(
      <AuthProvider>
        <AuthHarness onReady={() => {}} />
      </AuthProvider>
    )

    await waitFor(() => {
      expect(screen.getByTestId('auth-state')).toHaveTextContent('logged-out')
    })
    const params = new URLSearchParams(window.location.search)
    expect(params.get('line_code')).toBeNull()
    expect(params.get('line_auth')).toBeNull()
    expect(params.get('line_error')).toBe('ลิงก์เข้าสู่ระบบหมดอายุ กรุณาเข้าสู่ระบบใหม่อีกครั้ง')
  })

  it('exchanges a line_magic token via POST so Android openExternalBrowser=1 GET prefetch never burns it', async () => {
    window.history.replaceState({}, '', '/?line_magic=MAGICPWA123&openExternalBrowser=1')
    const fetchMock = vi.fn(async (url) => {
      if (String(url) === '/api/auth/line/exchange') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            token: 'pwa-fresh-token',
            user: { id: 'u1', username: 'pwauser', role: 'viewer', permissions: {} },
          }),
        }
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) }
    })
    globalThis.fetch = fetchMock

    render(
      <AuthProvider>
        <AuthHarness onReady={() => {}} />
      </AuthProvider>
    )

    await waitFor(() => {
      expect(screen.getByTestId('auth-state')).toHaveTextContent('pwauser')
    })
    const exchangeCall = fetchMock.mock.calls.find(([url]) => String(url) === '/api/auth/line/exchange')
    expect(exchangeCall).toBeTruthy()
    expect(exchangeCall[1].method).toBe('POST')
    expect(JSON.parse(exchangeCall[1].body)).toEqual({ magic_token: 'MAGICPWA123' })
    expect(localStorage.getItem('textileops_auth_token')).toBe('pwa-fresh-token')
    expect(window.location.search).not.toContain('line_magic')
  })
})
