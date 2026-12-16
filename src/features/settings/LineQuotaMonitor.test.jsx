// src/features/settings/LineQuotaMonitor.test.jsx
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { LineQuotaMonitor } from './LineQuotaMonitor'
import * as lineUtils from '../../utils/line'

describe('LineQuotaMonitor Component', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('renders nothing when isEnabled is false', () => {
    const { container } = render(<LineQuotaMonitor isEnabled={false} />)
    expect(container.firstChild).toBeNull()
  })

  it('renders quota statistics when live data is loaded', async () => {
    vi.spyOn(lineUtils, 'fetchLineQuota').mockResolvedValue({
      ok: true,
      is_unlimited: false,
      limit: 500,
      used: 120,
      remaining: 380,
      percent: 24.0,
      level: 'normal',
      bot_info: {
        display_name: 'Gemma CMMS Bot',
        basic_id: '@cmms_bot',
      },
      last_updated: '2026-11-10T12:00:00Z',
    })

    render(<LineQuotaMonitor isEnabled={true} />)

    expect(await screen.findByText('สถานะโควต้า LINE Messaging API')).toBeInTheDocument()
    expect(await screen.findByText('500 ข้อความ')).toBeInTheDocument()
    expect(await screen.findByText('120 ข้อความ')).toBeInTheDocument()
    expect(await screen.findByText('380 ข้อความ')).toBeInTheDocument()
    expect(await screen.findByText('24%')).toBeInTheDocument()
    expect(await screen.findByText('Gemma CMMS Bot')).toBeInTheDocument()
  })

  it('renders low quota automated alert banner when remaining is under 10%', async () => {
    vi.spyOn(lineUtils, 'fetchLineQuota').mockResolvedValue({
      ok: true,
      is_unlimited: false,
      limit: 300,
      used: 280,
      remaining: 20,
      percent: 93.3,
      level: 'warning',
      is_low_quota: true,
      warning_title: '⚠️ โควต้า LINE ใกล้หมด (< 10%)',
      warning_message: 'โควต้าข้อความ Push ประจำเดือนเหลือเพียง 20 ข้อความ',
      last_updated: '2026-11-10T12:00:00Z',
    })

    render(<LineQuotaMonitor isEnabled={true} />)

    expect(await screen.findByText('⚠️ โควต้า LINE ใกล้หมด (< 10%)')).toBeInTheDocument()
    expect(await screen.findByText(/เหลือ 20 ข้อความ/)).toBeInTheDocument()
    expect(await screen.findByText(/โควต้าข้อความ Push ประจำเดือนเหลือเพียง 20 ข้อความ/)).toBeInTheDocument()
  })

  it('renders error warning banner when token is not configured or invalid', async () => {
    vi.spyOn(lineUtils, 'fetchLineQuota').mockResolvedValue({
      ok: false,
      not_configured: true,
      error: 'ยังไม่ได้กำหนด Channel Access Token ในระบบการตั้งค่า LINE',
    })

    render(<LineQuotaMonitor isEnabled={true} />)

    expect(await screen.findByText(/ยังไม่ได้กำหนด Channel Access Token/)).toBeInTheDocument()
  })

  it('triggers refresh when clicking the refresh button', async () => {
    const fetchSpy = vi.spyOn(lineUtils, 'fetchLineQuota').mockResolvedValue({
      ok: true,
      is_unlimited: false,
      limit: 500,
      used: 10,
      remaining: 490,
      percent: 2.0,
      level: 'normal',
      last_updated: '2026-11-10T12:00:00Z',
    })

    render(<LineQuotaMonitor isEnabled={true} />)

    const refreshBtn = await screen.findByRole('button', { name: /รีเฟรช/ })
    fireEvent.click(refreshBtn)

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(2)
    })
  })

  it('A-24: view-only users can read quota data but cannot change thresholds or send test alerts', async () => {
    vi.spyOn(lineUtils, 'fetchLineQuota').mockResolvedValue({
      ok: true,
      is_unlimited: false,
      limit: 300,
      used: 20,
      remaining: 280,
      percent: 6.7,
      level: 'normal',
      last_updated: '2026-11-10T12:00:00Z',
    })
    const testSpy = vi.spyOn(lineUtils, 'sendLineQuotaAlertTest').mockResolvedValue({ ok: true })

    render(<LineQuotaMonitor isEnabled={true} canEdit={false} line={{ quota_warning_threshold: 15 }} setLine={vi.fn()} />)

    expect(await screen.findByText('สถานะโควต้า LINE Messaging API')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /ส่งทดสอบแจ้งเตือน/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /20%/ })).not.toBeInTheDocument()
    expect(testSpy).not.toHaveBeenCalled()
  })

  it('allows selecting threshold and sending test quota alert to supervisor', async () => {
    vi.spyOn(lineUtils, 'fetchLineQuota').mockResolvedValue({
      ok: true,
      is_unlimited: false,
      limit: 300,
      used: 50,
      remaining: 250,
      percent: 16.7,
      level: 'normal',
      warning_threshold: 15,
      last_updated: '2026-11-10T12:00:00Z',
    })

    const testSpy = vi.spyOn(lineUtils, 'sendLineQuotaAlertTest').mockResolvedValue({
      ok: true,
      sent_to: 'U66f2b207af94e739c10a3cf937af2965',
      message: 'ส่งข้อความแจ้งเตือนทดสอบเข้า LINE หัวหน้าช่างสำเร็จเรียบร้อย',
    })

    const mockSetLine = vi.fn()
    const lineConfig = { quota_warning_threshold: 15, quota_notify_supervisor: true }

    render(<LineQuotaMonitor isEnabled={true} line={lineConfig} setLine={mockSetLine} />)

    // Verify threshold buttons
    expect(await screen.findByText('เกณฑ์แจ้งเตือนโควต้าเตือนล่วงหน้า')).toBeInTheDocument()
    const btn20 = screen.getByRole('button', { name: /20%/ })
    fireEvent.click(btn20)
    expect(mockSetLine).toHaveBeenCalledWith(expect.any(Function))

    // Click test send button
    const sendTestBtn = screen.getByRole('button', { name: /ส่งทดสอบแจ้งเตือน/ })
    fireEvent.click(sendTestBtn)

    await waitFor(() => {
      expect(testSpy).toHaveBeenCalledTimes(1)
      expect(screen.getByText(/ส่งข้อความแจ้งเตือนทดสอบเข้า LINE หัวหน้าช่างสำเร็จเรียบร้อย/)).toBeInTheDocument()
    })
  })
})
