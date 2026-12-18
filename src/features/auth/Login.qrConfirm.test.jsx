import { render, screen, fireEvent, act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const authMocks = vi.hoisted(() => ({
  login: vi.fn(),
  loginWithToken: vi.fn(),
}))

vi.mock('../../contexts/LanguageContext', () => ({
  useT: () => ({ t: (k) => k }),
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => authMocks,
}))
vi.mock('../../api/dbClient', () => ({
  getActiveDbProvider: () => 'd1',
}))
vi.mock('qrcode.react', () => ({
  QRCodeSVG: ({ value }) => <div data-testid="qr-svg" data-value={value} />,
}))

import Login from './Login'

describe('Login desktop QR confirmation flow', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('sends poll_secret, shows awaiting_confirm, and surfaces phone cancellation as an error', async () => {
    let pollCount = 0
    const fetchMock = vi.fn(async (url) => {
      const target = String(url)
      if (target.startsWith('/api/auth/line/login?format=json')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            mode: 'oauth',
            session_code: 'ABC123',
            poll_secret: 'secret-xyz',
            url: 'https://x.test/api/auth/line/login?resume_state=opaque',
          }),
        }
      }
      if (target.startsWith('/api/auth/line/login?check_session=')) {
        pollCount += 1
        if (pollCount === 1) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ ok: true, status: 'awaiting_confirm' }),
          }
        }
        return {
          ok: false,
          status: 403,
          json: async () => ({
            ok: false,
            status: 'denied',
            error: 'การเข้าสู่ระบบถูกยกเลิกจากอุปกรณ์มือถือ',
          }),
        }
      }
      throw new Error(`unexpected fetch: ${target}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    render(<Login />)
    fireEvent.click(screen.getByRole('button', { name: /สแกน QR Code/ }))

    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(screen.getByTestId('qr-svg')).toHaveAttribute('data-value', 'https://x.test/api/auth/line/login?resume_state=opaque')

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })
    expect(screen.getByText('รอการยืนยันจากมือถือ (รหัส #ABC123)')).toBeInTheDocument()
    expect(screen.getByText(/ตรวจสอบรหัส/)).toBeInTheDocument()
    const [firstPollUrl, firstPollOptions] = fetchMock.mock.calls[1]
    expect(firstPollUrl).toContain('check_session=ABC123')
    expect(firstPollUrl).not.toContain('poll_secret')
    expect(firstPollOptions?.headers?.['X-QR-Poll-Secret']).toBe('secret-xyz')

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })
    expect(screen.getByText('การเข้าสู่ระบบถูกยกเลิกจากอุปกรณ์มือถือ')).toBeInTheDocument()
    expect(pollCount).toBe(2)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(4000)
    })
    expect(pollCount).toBe(2)
    expect(authMocks.loginWithToken).not.toHaveBeenCalled()
  })
})
