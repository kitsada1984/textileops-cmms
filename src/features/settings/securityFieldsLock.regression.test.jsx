import { render, screen } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }),
}))

import { LineSettings } from './lineSettings'
import { TelegramSettings } from './telegramSettings'
import { AiVisionSettings } from './aiVisionSettings'

const lineCfg = {
  provider: 'line_oa',
  is_enabled: true,
  channel_access_token: 'line-token',
  channel_secret: 'line-secret',
  login_enabled: true,
  login_channel_id: '2001234567',
  login_channel_secret: 'login-secret',
  login_callback_url: '',
  login_default_role: 'viewer',
  supervisors: [{ name: 'หัวหน้า', user_id: 'U1' }],
  technicians: [],
  needle_keepers: [],
  app_base_url: 'https://app.example',
}

const baseLineProps = {
  canManageSecurityFields: false,
  line: lineCfg,
  setLine: vi.fn(),
  lineContacts: [],
  lineContactLoading: false,
  lineTesting: false,
  lineIsOk: true,
  lineMsg: '',
  webhookCopied: false,
  setWebhookCopied: vi.fn(),
  showLineToken: false,
  setShowLineToken: vi.fn(),
  loadLineContactsList: vi.fn(),
  addLineContact: vi.fn(),
  saveLine: vi.fn(),
  handleTestLine: vi.fn(),
  toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}

describe('B-4: non-admin settings editor cannot edit server-preserved security fields', () => {
  it('locks LINE channel token, login settings, supervisors and app URL', () => {
    render(<LineSettings {...baseLineProps} />)
    const tokenInput = screen.getByDisplayValue('line-token')
    expect(tokenInput).toBeDisabled()
    expect(screen.getByDisplayValue('2001234567')).toBeDisabled()
    expect(screen.getByDisplayValue('login-secret')).toBeDisabled()
    expect(screen.getByDisplayValue('https://app.example')).toBeDisabled()
    expect(screen.getByDisplayValue('หัวหน้า')).toBeDisabled()
    expect(screen.getAllByRole('checkbox').some((box) => box.disabled)).toBe(true)
  })

  it('locks LINE Notify tokens when the notify provider is selected', () => {
    render(
      <LineSettings
        {...baseLineProps}
        line={{
          ...lineCfg,
          provider: 'line_notify',
          notify_token: 'notify-tok',
          needle_keeper_notify_token: 'keeper-notify-tok',
        }}
      />
    )
    expect(screen.getByDisplayValue('notify-tok')).toBeDisabled()
    expect(screen.getByDisplayValue('keeper-notify-tok')).toBeDisabled()
  })

  it('locks the Gemini key, save and test controls for non-admins', () => {
    render(
      <AiVisionSettings
        geminiKey="AIzaSyTestKey"
        setGeminiKey={vi.fn()}
        geminiModel="gemini-3.1-flash-lite"
        setGeminiModel={vi.fn()}
        showGeminiKey={false}
        setShowGeminiKey={vi.fn()}
        geminiTesting={false}
        geminiStatus={null}
        setGeminiStatus={vi.fn()}
        geminiSaving={false}
        handleSaveGemini={vi.fn()}
        handleTestGemini={vi.fn()}
        canManageSecurityFields={false}
      />
    )

    expect(screen.getByDisplayValue('AIzaSyTestKey')).toBeDisabled()
    expect(screen.getByRole('button', { name: /บันทึกการตั้งค่า Gemini/i })).toBeDisabled()
    expect(screen.getByRole('button', { name: /ทดสอบการเชื่อมต่อ/i })).toBeDisabled()
  })

  it('locks Telegram bot token and app base URL', () => {
    const tg = {
      bot_token: 'tg-token',
      app_base_url: 'https://tg.example',
      admins: [],
      supervisors: [],
      technicians: [],
    }
    render(
      <TelegramSettings
        canEdit={true}
        canManageSecurityFields={false}
        tg={tg}
        setTg={vi.fn()}
        tgContacts={[]}
        tgContactLoading={false}
        tgTesting={false}
        tgIsOk={true}
        tgMsg=""
        loadTgContacts={vi.fn()}
        addTgContact={vi.fn()}
        saveTg={vi.fn()}
        handleTestTg={vi.fn()}
        setAdminModalMode={vi.fn()}
        setAdminModalIndex={vi.fn()}
        setAdminFormName={vi.fn()}
        setAdminFormChatId={vi.fn()}
        setAdminAuthPwd={vi.fn()}
        setAdminAuthError={vi.fn()}
        setAdminStep={vi.fn()}
        setAdminModalOpen={vi.fn()}
      />
    )
    expect(screen.getByDisplayValue('tg-token')).toBeDisabled()
    expect(screen.getByDisplayValue('https://tg.example')).toBeDisabled()
  })
})
