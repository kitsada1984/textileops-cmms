import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import D1TestPage from './D1TestPage'
import * as lineUtils from '../../utils/line'

const toastError = vi.fn()

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => ({ success: vi.fn(), error: toastError, warning: vi.fn(), info: vi.fn() }),
}))

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1', role: 'admin' }, refreshUser: vi.fn() }),
  hasPerm: () => true,
}))

vi.mock('../../utils/line', () => ({
  loadLineSettingsDB: vi.fn(),
  saveLineSettingsDB: vi.fn(),
  fetchLineQuota: vi.fn(),
  sendLineQuotaAlertTest: vi.fn(),
}))

vi.mock('../../api/d1Client', () => ({
  d1: {
    channel: () => ({
      on: () => ({
        subscribe: (cb) => {
          cb?.('SUBSCRIBED')
          return { unsubscribe: vi.fn() }
        },
      }),
    }),
    from: () => ({
      select: () => ({
        limit: () => Promise.resolve({ data: [], error: null }),
      }),
    }),
  },
}))

vi.mock('../../supabase', () => ({
  supabase: {
    from: () => ({
      select: () => ({
        limit: () => Promise.resolve({ data: [], error: null }),
      }),
    }),
  },
}))

vi.mock('../../api/dbClient', () => ({
  getActiveDbProvider: () => 'd1',
  setDbProvider: vi.fn(),
}))

describe('A-4: D1TestPage LINE quota optimistic update rolls back on save failure', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    global.fetch = vi.fn().mockRejectedValue(new Error('offline'))
    lineUtils.loadLineSettingsDB.mockResolvedValue({
      provider: 'line_oa',
      quota_warning_threshold: 15,
      quota_notify_supervisor: true,
    })
    lineUtils.fetchLineQuota.mockResolvedValue({
      ok: true,
      percent: 10,
      limit: 500,
      used: 50,
      remaining: 450,
      level: 'normal',
      last_updated: '2026-12-16T00:00:00.000Z',
    })
    lineUtils.saveLineSettingsDB.mockRejectedValue(new Error('409 conflict'))
  })

  it('reverts the threshold and shows an error toast when saveLineSettingsDB rejects', async () => {
    render(<D1TestPage initialTab="line_quota" />)

    const btn20 = await screen.findByRole('button', { name: /20%/ })
    const btn15 = screen.getByRole('button', { name: /15%/ })
    expect(btn15.className).toContain('bg-amber-500')

    fireEvent.click(btn20)

    await waitFor(() => {
      expect(lineUtils.saveLineSettingsDB).toHaveBeenCalledWith(
        expect.objectContaining({ quota_warning_threshold: 20 })
      )
    })
    await waitFor(() => expect(toastError).toHaveBeenCalled())

    // UI and ref revert to the previous saved threshold (15%).
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /15%/ }).className).toContain('bg-amber-500')
      expect(screen.getByRole('button', { name: /20%/ }).className).not.toContain('bg-amber-500')
    })
  })
})
