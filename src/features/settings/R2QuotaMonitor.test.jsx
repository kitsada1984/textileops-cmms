import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { R2QuotaMonitor } from './R2QuotaMonitor'

vi.mock('../../api/d1Client', () => ({
  getAuthToken: () => 'admin-token',
}))

describe('R2QuotaMonitor', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('loads and displays R2 storage quota, object count, and folder breakdown', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        ok: true,
        totalBytes: 50 * 1024 * 1024,
        limitBytes: 10 * 1024 * 1024 * 1024,
        percent: 0.49,
        objectCount: 185,
        level: 'ok',
        truncated: false,
        folders: [
          { folder: 'legacy/spare-parts', count: 67, bytes: 20 * 1024 * 1024 },
          { folder: 'legacy/machines', count: 61, bytes: 15 * 1024 * 1024 },
        ],
      }),
    }))
    vi.stubGlobal('fetch', fetchMock)

    render(<R2QuotaMonitor />)

    expect(await screen.findByText(/185/)).toBeInTheDocument()
    expect(screen.getByText('legacy/spare-parts')).toBeInTheDocument()
    expect(screen.getByText('legacy/machines')).toBeInTheDocument()
    expect(screen.getByText(/50\.00 MB/)).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/r2-quota',
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer admin-token' }),
      })
    )
  })

  it('shows error message when API fails and recovers on refresh', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({
        ok: false,
        json: async () => ({ ok: false, error: 'Forbidden' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          ok: true,
          totalBytes: 1024,
          limitBytes: 10 * 1024 * 1024 * 1024,
          percent: 0.01,
          objectCount: 1,
          level: 'ok',
          truncated: false,
          folders: [],
        }),
      })
    vi.stubGlobal('fetch', fetchMock)

    render(<R2QuotaMonitor />)
    expect(await screen.findByText('Forbidden')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /รีเฟรช/i }))
    await waitFor(() => {
      expect(screen.getByText(/1\.00 KB/)).toBeInTheDocument()
    })
  })
})
