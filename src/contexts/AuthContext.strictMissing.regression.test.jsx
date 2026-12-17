import { render, screen, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { AuthProvider, useAuth } from './AuthContext'

const { mockSingle } = vi.hoisted(() => ({
  mockSingle: vi.fn(),
}))

vi.mock('../supabase', () => {
  const chain = {
    select: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    single: (...args) => mockSingle(...args),
  }
  return { supabase: { from: vi.fn(() => chain) } }
})

vi.mock('../api/dbClient', () => ({
  db: { from: vi.fn() },
  getActiveDbProvider: () => 'supabase',
}))

vi.mock('../api/realtimeSync', () => ({
  useRealtimeTables: () => {},
}))

function AuthHarness() {
  const ctx = useAuth()
  return <div data-testid="auth-state">{ctx.user ? ctx.user.username : 'logged-out'}</div>
}

describe('A-02 AuthContext strict missing-row refresh', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    localStorage.setItem('app_user', JSON.stringify({
      id: 'u1',
      username: 'alice',
      role: 'admin',
      permissions: '{}',
    }))
  })

  it('A-02 regression: Supabase transport 404 during refresh does not log the user out', async () => {
    mockSingle.mockResolvedValue({
      data: null,
      error: Object.assign(new Error('404 Not Found'), { status: 404 }),
    })

    render(
      <AuthProvider>
        <AuthHarness />
      </AuthProvider>
    )

    await waitFor(() => expect(mockSingle).toHaveBeenCalled())
    await waitFor(() => {
      expect(screen.getByTestId('auth-state')).toHaveTextContent('alice')
    })
    expect(localStorage.getItem('app_user')).not.toBeNull()
  })
})
