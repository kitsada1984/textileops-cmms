import { render, waitFor, act } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { AuthProvider, useAuth } from './AuthContext'

vi.mock('../api/dbClient', () => ({
  db: { from: vi.fn() },
  getActiveDbProvider: () => 'd1',
  setAuthToken: vi.fn((tok) => {
    if (tok) localStorage.setItem('textileops_auth_token', tok)
    else localStorage.removeItem('textileops_auth_token')
  }),
  getAuthToken: () => localStorage.getItem('textileops_auth_token') || '',
}))
vi.mock('../api/realtimeSync', () => ({ useRealtimeTables: () => {} }))

function AuthHarness({ onReady }) {
  const ctx = useAuth()
  onReady(ctx)
  return <div data-testid="auth-state">{ctx.user ? ctx.user.username : 'logged-out'}</div>
}

describe('AuthContext logout clears cached configuration and baselines', () => {
  const realFetch = globalThis.fetch

  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    window.history.replaceState({}, '', '/')
  })

  afterEach(() => {
    globalThis.fetch = realFetch
    vi.restoreAllMocks()
  })

  it('B-04/A-01: removes app table caches and sessionStorage baselines while preserving unrelated keys', async () => {
    localStorage.setItem('app_user', JSON.stringify({ id: 'u1', username: 'admin1', role: 'admin' }))
    localStorage.setItem('textileops_auth_token', 'tok-123')
    localStorage.setItem('textileops_tbl_appconfigs', JSON.stringify([
      { key: 'line_settings', value: JSON.stringify({ channel_access_token: 'secret-line' }) },
    ]))
    localStorage.setItem('textileops_tbl_technicians', JSON.stringify([{ Name: 'tech', Phone: '0800000000' }]))
    localStorage.setItem('txops_tbl_technicians', JSON.stringify([{ Name: 'tech', Phone: '0800000000' }]))
    localStorage.setItem('unrelated_pref', 'keep-me')
    sessionStorage.setItem('line_settings_baseline_v1', JSON.stringify({ channel_access_token: 'secret-line' }))
    sessionStorage.setItem('telegram_settings_baseline_v1', JSON.stringify({ bot_token: 'secret-tg' }))
    sessionStorage.setItem('unrelated_session', 'keep-session')

    globalThis.fetch = vi.fn(async (url) => {
      if (String(url).includes('/api/d1/auth/me')) {
        return { ok: true, status: 200, json: async () => ({ ok: true, user: { id: 'u1', username: 'admin1', role: 'admin' } }) }
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) }
    })

    let latestCtx
    render(<AuthProvider><AuthHarness onReady={(ctx) => { latestCtx = ctx }} /></AuthProvider>)
    await waitFor(() => expect(latestCtx?.user).toBeTruthy())

    act(() => { latestCtx.logout() })

    expect(screenState()).toBeTruthy()
    expect(localStorage.getItem('textileops_tbl_appconfigs')).toBeNull()
    expect(localStorage.getItem('textileops_tbl_technicians')).toBeNull()
    expect(localStorage.getItem('txops_tbl_technicians')).toBeNull()
    expect(sessionStorage.getItem('line_settings_baseline_v1')).toBeNull()
    expect(sessionStorage.getItem('telegram_settings_baseline_v1')).toBeNull()
    expect(localStorage.getItem('unrelated_pref')).toBe('keep-me')
    expect(sessionStorage.getItem('unrelated_session')).toBe('keep-session')
  })
})

function screenState() {
  return document.querySelector('[data-testid="auth-state"]')
}
